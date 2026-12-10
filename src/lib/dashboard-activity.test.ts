import { describe, expect, it } from "vitest";
import { activityDetails, computeScopeActivity, periodCount, periodDetails, periodMonths, seriesCount, seriesWindow, filterByTrack, groupByCompany } from "./dashboard-activity";
import type { Contact } from "./types";

const contact = (over: Partial<Contact>): Contact =>
  ({ name: "", title: "", company: "", interactions: [], portCoIntros: [], portCoEngagements: [], eventsAttended: [], eventsInvited: [], ...over }) as Contact;

describe("records behind the activity bars", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const a = computeScopeActivity(
    new Set(["acme"]),
    [
      contact({
        name: "Jane Smith", company: "BigCo",
        portCoEngagements: [{ portco: "Acme", date: "2026-10-05", sources: ["Introduction"] as never }],
        interactions: [{ id: "1", date: "2026-11-02", type: "Meeting" as never, summary: "Pilot review" }],
      }),
      contact({ name: "Old Timer", portCoEngagements: [{ portco: "Acme", date: "2024-01-05", sources: ["Introduction"] as never }] }),
      contact({ name: "Elsewhere", portCoEngagements: [{ portco: "Other", date: "2026-10-05", sources: ["Introduction"] as never }] }),
    ],
    { acme: [{ id: "e", date: "2026-10-20", name: "Summit", type: "conference" }] },
    now,
    {
      workstreams: [
        { companyKey: "acme", name: "Storage pilot", segment: "BD", status: "Working", priority: "Medium", owner: "Julia Beech", lastActivity: "2026-11-15" },
        { companyKey: "acme", name: "Old motion", segment: "GTM", status: "Stalled", priority: "High", owner: "Chris Falloon", lastActivity: "2026-11-03" },
        { companyKey: "acme", name: "Never touched", segment: "GTM", status: "Not set", priority: "", owner: "", lastActivity: "" },
        { companyKey: "other", name: "Out of view", segment: "BD", status: "Working", priority: "High", owner: "", lastActivity: "2026-11-15" },
      ],
      touches: [
        { track: "GTM", companyKey: "acme", name: "Pitch review", date: "2026-11-20", owner: "Shane Earley" },
        { track: "BD", companyKey: "acme", name: "Buyer call", date: "2026-11-21" },
        { track: "BD", companyKey: "acme", name: "Undated" },
        { track: "BD", companyKey: "other", name: "Out of view", date: "2026-11-21" },
      ],
    },
  );
  it("lists exactly the records each bar counts", () => {
    for (const series of ["introductions", "events", "workstreams", "activity"] as const) {
      for (const m of a.monthly) expect(activityDetails(a.details, series, m.month)).toHaveLength(seriesCount(m, series));
    }
  });
  it("counts a workstream in the month of its most recent activity", () => {
    const nov = a.monthly.find((m) => m.month === "2026-11")!;
    expect(nov.workstreams).toBe(2);
    expect(a.workstreams).toEqual({ all: 3, ttm: 2, t90: 2 });
    expect(activityDetails(a.details, "workstreams", "2026-11").map((d) => d.title)).toEqual(["Storage pilot", "Old motion"]);
  });
  it("stacks go-to-market and business development activity in one chart", () => {
    const nov = a.monthly.find((m) => m.month === "2026-11")!;
    expect([nov.gtm, nov.bd]).toEqual([1, 1]);
    expect(seriesCount(nov, "activity")).toBe(2);
    expect(seriesWindow(a, "activity")).toEqual({ all: 3, ttm: 2, t90: 2 });
  });
  it("groups records under their company A to Z and filters to BD or GTM", () => {
    const ws = activityDetails(a.details, "workstreams", null);
    expect(filterByTrack(ws, "BD").map((d) => d.title)).toEqual(["Storage pilot"]);
    expect(filterByTrack(ws, "GTM").map((d) => d.title)).toEqual(["Old motion"]);
    expect(filterByTrack(ws, "all")).toHaveLength(2);
    const mixed = [{ ...ws[0]!, companyKey: "zeta" }, ws[1]!, { ...ws[0]!, title: "Second" }];
    expect(groupByCompany(mixed, (k) => k.toUpperCase()).map((g) => [g.name, g.items.map((d) => d.title)])).toEqual([
      ["ACME", ["Old motion", "Second"]], ["ZETA", ["Storage pilot"]],
    ]);
  });
  it("lists every company in view at a shared event once, with the attendee count", () => {
    const shared = computeScopeActivity(new Set(["acme", "beta"]), [], {
      acme: [{ id: "1", date: "2026-12-02", name: "Holiday Lunch", type: "dinner", attendees: 40 }],
      beta: [{ id: "2", date: "2026-12-02", name: "Holiday Lunch", type: "dinner", attendees: 40 }],
    }, now);
    const [event, ...rest] = activityDetails(shared.details, "events", null);
    expect(rest).toHaveLength(0);
    expect([event!.companyKeys, event!.attendees]).toEqual([["acme", "beta"], 40]);
  });
  it("lists exactly the records behind the 90-day, 12-month and all-time numbers", () => {
    for (const series of ["introductions", "events", "workstreams", "activity"] as const) {
      for (const period of ["t90", "ttm", "all"]) expect(periodDetails(a, series, period)).toHaveLength(periodCount(a, series, period));
    }
    expect(periodDetails(a, "introductions", "all").map((d) => d.title)).toEqual(["Jane Smith", "Old Timer"]);
    expect(periodDetails(a, "workstreams", "all").map((d) => d.title)).toEqual(["Storage pilot", "Old motion", "Never touched"]);
    expect(periodCount(a, "workstreams", "2026-11")).toBe(2);
  });
  it("highlights the months a period covers", () => {
    expect([...periodMonths(a, "2026-11")]).toEqual(["2026-11"]);
    expect([...periodMonths(a, "t90")]).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(periodMonths(a, "all").size).toBe(12);
  });
  it("names the person and company for an introduction, and the event for an event", () => {
    expect(activityDetails(a.details, "introductions", "2026-10")).toEqual([
      { series: "introductions", month: "2026-10", date: "2026-10-05", title: "Jane Smith", sub: "BigCo · introduced to Acme", companyKey: "acme", intro: { person: "Jane Smith", company: "BigCo", website: "", note: "" } },
    ]);
    expect(activityDetails(a.details, "events", null).map((d) => d.title)).toEqual(["Summit"]);
    expect(activityDetails(a.details, "introductions", null).map((d) => d.title)).toEqual(["Jane Smith"]);
  });
});

describe("recorded introductions", () => {
  it("adds introductions captured in notes to the month they happened, for companies in view only", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const out = computeScopeActivity(new Set(["skan"]), [], {}, now, {
      introductions: [
        { companyKey: "skan", title: "Intro to Dell ISG", person: "Richard", date: "2026-11-20" },
        { companyKey: "other", title: "Elsewhere", date: "2026-11-20" },
      ],
    });
    expect(out.monthly.find((m) => m.month === "2026-11")?.introductions).toBe(1);
    expect(out.introductions.ttm).toBe(1);
  });
  it("carries who the company was introduced to", () => {
    const out = computeScopeActivity(new Set(["skan"]), [], {}, new Date("2026-12-10T00:00:00Z"), {
      introductions: [{ companyKey: "skan", title: "Intro to JPMC", person: "Andrew Stugart", company: "JPMC", website: "jpmorgan.com", note: "Founders met Andrew.", date: "2026-12-02" }],
    });
    expect(periodDetails(out, "introductions", "2026-12")[0]?.intro).toEqual({ person: "Andrew Stugart", company: "JPMC", website: "jpmorgan.com", note: "Founders met Andrew." });
  });
});

describe("first link is the introduction", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  const intro = (companyKey: string, person: string, date: string, company = "") => ({ companyKey, title: "Note", person, date, ...(company ? { company } : {}) });
  it("counts a company and a person once, at the first record linking them", () => {
    const out = computeScopeActivity(new Set(["skan", "redis"]), [], {}, now, {
      introductions: [intro("skan", "Ann Lee", "2026-12-02"), intro("skan", "Ann Lee", "2026-10-06"), intro("skan", "ann lee", "2026-11-09"), intro("redis", "Ann Lee", "2026-11-09"), intro("skan", "Raj Roy", "2026-11-09")],
    });
    expect(out.introductions.ttm).toBe(3);
    expect(out.monthly.find((m) => m.month === "2026-10")?.introductions).toBe(1);
    expect(out.monthly.find((m) => m.month === "2026-11")?.introductions).toBe(2);
    expect(out.monthly.find((m) => m.month === "2026-12")?.introductions).toBe(0);
  });
  it("does not count a later record when the register already linked them", () => {
    const people = [
      contact({ name: "Ann Lee", company: "BigCo", portCoEngagements: [{ portco: "Skan", date: "2026-03-05", sources: ["direct introduction"] as never }] }),
      contact({ name: "Raj Roy", company: "BigCo", portCoEngagements: [{ portco: "Skan", date: "2026-03-05", sources: ["activity interaction"] as never }] }),
      contact({ name: "Eve Fan", company: "BigCo", portCoEngagements: [{ portco: "Skan", date: "2026-03-05", sources: ["event exposure"] as never }] }),
    ];
    const out = computeScopeActivity(new Set(["skan"]), people, {}, now, {
      introductions: [intro("skan", "Ann Lee", "2026-11-09"), intro("skan", "Raj Roy", "2026-11-09"), intro("skan", "Eve Fan", "2026-11-09")],
    });
    // Ann: the register introduction. Raj: already working together, no introduction. Eve: only shared an event, so the note is the introduction.
    expect(out.monthly.find((m) => m.month === "2026-03")?.introductions).toBe(1);
    expect(out.monthly.find((m) => m.month === "2026-11")?.introductions).toBe(1);
  });
  it("never counts someone at the portfolio company itself", () => {
    const people = [
      contact({ name: "Chitrang Shah", company: "Savant Labs", email: "c@savantlabs.io", portCoEngagements: [{ portco: "Savant Labs", date: "2026-11-05", sources: ["direct introduction"] as never }] }),
      contact({ name: "Tyler Jewell", company: "", email: "tyler@akka.io", portCoEngagements: [{ portco: "Akka", date: "2026-11-05", sources: ["direct introduction"] as never }] }),
    ];
    const out = computeScopeActivity(new Set(["savant labs", "akka"].map((k) => k)), people, {}, now, {
      introductions: [intro("akka", "Jon Doe", "2026-11-09", "Akka")],
    });
    expect(out.introductions.all).toBe(0);
  });
  it("treats a first name and the full name on one company as one person, and skips the company's own and DTC people", () => {
    const out = computeScopeActivity(new Set(["ascerta", "iotech"]), [], {}, now, {
      introductions: [
        intro("ascerta", "Ashlyn", "2026-12-04"), intro("ascerta", "Ashlyn Lackey", "2026-12-08", "Prudential"),
        intro("iotech", "Brad Corrion", "2026-11-23", "IOTech Systems"), intro("ascerta", "Scott Darling", "2026-12-07", "Dell Technologies Capital"),
      ],
    });
    expect(out.introductions.all).toBe(1);
    expect(periodDetails(out, "introductions", "all")[0]?.date).toBe("2026-12-04");
  });
});
