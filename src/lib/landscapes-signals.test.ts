import { describe, expect, it } from "vitest";
import { buildLandscapesPreviewRows, buildLandscapesSyncPayload } from "./landscapes-payload";
import { landscapesSignalDate, landscapesSourceUrl, toLandscapesSignal } from "./landscapes-signals";

const NOW = new Date("2026-12-17T12:00:00Z");

const company = (urid: string, name: string) => ({
  id: urid,
  urid,
  name,
  website: `https://${name.toLowerCase().replace(/\W/g, "")}.com`,
  description: "",
  location: "",
  sector: "",
  domain: "Security" as const,
});

/** A full stored Signals row, internal fields included, as the feed loader passes it. */
const stored = (over: Record<string, unknown>) => ({
  id: "s1234abcd",
  dateFound: "2026-12-01",
  type: "awareness",
  status: "New",
  person: "",
  company: "Akka",
  email: "",
  category: "Product/Milestone",
  signal: "Akka announced a new agentic platform for regulated industries.",
  sourceUrl: "https://akka.io/blog/new-platform",
  subject: "",
  body: "Hi Dana, congratulations on the launch",
  relevance: 9,
  justification: "Worth a note to the CTO",
  urgency: "high",
  timing: "this week",
  sourceType: "PortCo News",
  docUrl: "",
  hasBody: true,
  eventId: "sev-1",
  materiality: 4.8,
  rankScore: 39,
  badges: "CONFIRMED_BY_PRESS",
  scoreBreakdown: '{"rank":39}',
  headline: "Akka launches agentic platform for regulated industries",
  ...over,
});

const feed = (signals: ReturnType<typeof stored>[], profiles: { urid: string; company: string; fields: Record<string, string> }[] = []) =>
  buildLandscapesSyncPayload(
    buildLandscapesPreviewRows([company("u-akka", "Akka"), company("u-druva", "Druva"), company("u-net", "Netskope")], profiles, signals, NOW),
    NOW.toISOString(),
  );

describe("Landscapes company signals", () => {
  it("attaches signals to the right canonical company, newest first", () => {
    const payload = feed([
      stored({ id: "a-old", dateFound: "2026-10-02" }),
      stored({ id: "a-new", dateFound: "2026-12-10", company: "  akka " }),
      stored({ id: "d-1", company: "Druva", sourceUrl: "https://www.druva.com/blog/x" }),
      stored({ id: "x-1", company: "Akka Technologies" }),
    ]);
    const by = Object.fromEntries(payload.companies.map((c) => [c.crm_urid, c.signals.map((s) => s.id)]));
    expect(by["u-akka"]).toEqual(["a-new", "a-old"]);
    expect(by["u-druva"]).toEqual(["d-1"]);
  });

  it("normalizes dates to YYYY-MM-DD and drops impossible ones", () => {
    expect(landscapesSignalDate("2026-12-01")).toBe("2026-12-01");
    expect(landscapesSignalDate("2026-12-01T23:30:00-07:00")).toBe("2026-12-02");
    expect(landscapesSignalDate("12/1/2026")).toBe("2026-12-01");
    expect(landscapesSignalDate("2026-02-30")).toBeNull();
    expect(landscapesSignalDate("soon")).toBeNull();
    const payload = feed([stored({ id: "ok", dateFound: "12/3/2026" }), stored({ id: "bad", dateFound: "2026-13-40" })]);
    expect(payload.companies.find((c) => c.name === "Akka")?.signals.map((s) => [s.id, s.date])).toEqual([["ok", "2026-12-03"]]);
  });

  it("sends an empty array for a company with no signals, and for exited companies", () => {
    const payload = feed(
      [stored({}), stored({ id: "n-1", company: "Netskope" })],
      [{ urid: "u-net", company: "Netskope", fields: { "Company Stage": "Exited" } }],
    );
    for (const c of payload.companies) expect(Array.isArray(c.signals)).toBe(true);
    expect(payload.companies.find((c) => c.name === "Druva")?.signals).toEqual([]);
    expect(payload.companies.find((c) => c.name === "Netskope")?.signals).toEqual([]);
    expect(feed([]).companies.every((c) => c.signals.length === 0)).toBe(true);
  });

  it("excludes recommendation, people and private-document records", () => {
    const payload = feed([
      stored({ id: "rec", type: "recommendation", person: "Dana Lee", email: "dana@akka.io" }),
      stored({ id: "person", person: "Dana Lee" }),
      stored({ id: "doc", sourceUrl: "https://docs.google.com/document/d/abc" }),
      stored({ id: "saved", docUrl: "https://drive.google.com/file/d/abc" }),
      stored({ id: "keep" }),
    ]);
    expect(payload.companies.find((c) => c.name === "Akka")?.signals.map((s) => s.id)).toEqual(["keep"]);
  });

  it("sends only the six public fields in the exact shape", () => {
    const signal = feed([stored({})]).companies.find((c) => c.name === "Akka")?.signals[0];
    expect(signal).toEqual({
      id: "s1234abcd",
      date: "2026-12-01",
      title: "Akka launches agentic platform for regulated industries",
      summary: "Akka announced a new agentic platform for regulated industries.",
      category: "Product/Milestone",
      source_url: "https://akka.io/blog/new-platform",
    });
    const json = JSON.stringify(feed([stored({})]));
    for (const leak of ["Dana", "Worth a note", "this week", "sev-1", "CONFIRMED_BY_PRESS", "rank", "PortCo News", "justification", "urgency", "materiality", "badges"]) {
      expect(json).not.toContain(leak);
    }
  });

  it("keeps only public article links and valid ids, and limits to the last 12 months", () => {
    expect(landscapesSourceUrl("https://www.prnewswire.com/news/x.html")).toBe("https://www.prnewswire.com/news/x.html");
    for (const bad of ["", "ftp://a.com/x", "https://drive.google.com/file/d/1", "https://www.google.com/search?q=akka", "https://crm.dt-capital.net/portfolio", "https://www.bing.com/search?q=a", "not a url"]) {
      expect(landscapesSourceUrl(bad)).toBeNull();
    }
    expect(toLandscapesSignal(stored({ sourceUrl: "https://www.google.com/search?q=akka" }))?.source_url).toBeNull();
    expect(toLandscapesSignal(stored({ id: "bad id!" }))).toBeNull();
    expect(toLandscapesSignal(stored({ category: "" }))?.category).toBeNull();
    const payload = feed([stored({ id: "old", dateFound: "2025-12-01" }), stored({ id: "dup" }), stored({ id: "dup" })]);
    expect(payload.companies.find((c) => c.name === "Akka")?.signals.map((s) => s.id)).toEqual(["dup"]);
  });
});
