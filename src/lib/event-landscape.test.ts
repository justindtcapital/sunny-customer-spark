import { describe, expect, it } from "vitest";
import {
  addPortcoToCategory,
  buildEventLandscapePayload,
  buildLumaCreateBody,
  buildLumaDescription,
  chunkIds,
  isEmailAllowedForNetworkCheck,
  isValidLandscapeLumaUrl,
  localDateTimeToIso,
  mergeUniquePortcos,
  normalizeEmailList,
  removePortcoFromCategories,
  sanitizePortcoSuggestions,
} from "./event-landscape";

describe("event-landscape helpers", () => {
  it("allows an existing Luma link or no registration link", () => {
    expect(isValidLandscapeLumaUrl(" https://lu.ma/dtc-dinner ")).toBe(true);
    expect(isValidLandscapeLumaUrl("https://luma.com/dtc-dinner")).toBe(true);
    expect(isValidLandscapeLumaUrl("")).toBe(true);
    expect(isValidLandscapeLumaUrl("lu.ma/dtc-dinner")).toBe(false);
    expect(isValidLandscapeLumaUrl("https://")).toBe(false);
    expect(isValidLandscapeLumaUrl("javascript:alert(1)")).toBe(false);
    expect(isValidLandscapeLumaUrl("http://lu.ma/dtc-dinner")).toBe(false);
  });

  it("passes the pasted Luma link to the landscape unchanged apart from whitespace", () => {
    const input = {
      source: "event" as const,
      id: "evt-1",
      name: "DTC Dinner",
      purpose: "Connect founders",
      approach: "Dinner",
      intention: "Build relationships",
      sectors: ["AI"],
      portcos: ["Maven AGI"],
      attendee_emails: [],
    };
    expect(buildEventLandscapePayload({ ...input, luma_url: " https://lu.ma/dtc-dinner " }).luma_url)
      .toBe("https://lu.ma/dtc-dinner");
    expect(buildEventLandscapePayload(input).luma_url).toBeUndefined();
  });

  it("chunks IDs into batches of at most 200 and dedupes blanks", () => {
    const ids = Array.from({ length: 405 }, (_, i) => `id-${i}`);
    const chunks = chunkIds(["", " id-0 ", ...ids], 200);
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 5]);
  });

  it("normalizes and dedupes multi-email cells case-insensitively", () => {
    expect(
      normalizeEmailList(["Alice@Example.com; bob@corp.io", "alice@example.com", "not-an-email", ""]),
    ).toEqual(["alice@example.com", "bob@corp.io"]);
  });

  it("matches network-check emails case-insensitively across contacts and event/campaign pools", () => {
    const contacts = ["CEO@Acme.com; second@acme.com"];
    const attendees = ["Guest@Partner.org"];
    expect(isEmailAllowedForNetworkCheck("ceo@acme.com", [contacts])).toBe(true);
    expect(isEmailAllowedForNetworkCheck("SECOND@ACME.COM", [contacts])).toBe(true);
    expect(isEmailAllowedForNetworkCheck("guest@partner.org", [contacts, attendees])).toBe(true);
    expect(isEmailAllowedForNetworkCheck("stranger@unknown.io", [contacts, attendees])).toBe(false);
  });

  it("builds Luma venue vs online request bodies without combining geo_address_json and meeting_url", () => {
    const venue = buildLumaCreateBody({
      name: "DTC AI Dinner",
      start_at: "2026-12-10T17:00:00Z",
      end_at: "2026-12-10T20:00:00Z",
      timezone: "America/Chicago",
      locationType: "venue",
      location: "Austin, TX",
      description: buildLumaDescription({ purpose: "Gather AI leaders", intention: "Deepen ties", approach: "Small roundtable" }),
      visibility: "private",
    });
    expect(venue["geo_address_json"]).toEqual({ type: "manual", address: "Austin, TX" });
    expect(venue["meeting_url"]).toBeUndefined();
    expect(venue["description_md"]).toContain("### Goal");

    const online = buildLumaCreateBody({
      name: "Virtual Briefing",
      start_at: "2026-12-10T17:00:00Z",
      end_at: "2026-12-10T18:00:00Z",
      timezone: "America/Chicago",
      locationType: "online",
      location: "https://zoom.us/j/123456",
      description: "Briefing",
      visibility: "public",
    });
    expect(online["meeting_url"]).toBe("https://zoom.us/j/123456");
    expect(online["geo_address_json"]).toBeUndefined();
  });

  it("converts local wall time in an IANA timezone to UTC ISO-8601", () => {
    // Dec 10 in America/Chicago is CST (UTC-6): 11:00 local = 17:00Z
    expect(localDateTimeToIso("2026-12-10T11:00", "America/Chicago")).toBe("2026-12-10T17:00:00.000Z");
  });

  it("omits empty categories and normalizes attendee_emails in event-landscape payload", () => {
    const payload = buildEventLandscapePayload({
      source: "event",
      id: "evt-1",
      name: "AI Summit",
      purpose: "Explore AI infra.",
      approach: "Curated panels",
      intention: "Connect founders & CIOs",
      sectors: ["AI", "AI"],
      portcos: ["VAST Data"],
      attendee_emails: ["Guest@Example.com", "guest@example.com"],
      categories: [],
    });
    expect(payload.categories).toBeUndefined();
    expect(payload.sectors).toEqual(["AI"]);
    expect(payload.attendee_emails).toEqual(["guest@example.com"]);
  });

  it("keeps event-tagged PortCos and merges additional picks without duplicates", () => {
    expect(mergeUniquePortcos(["VAST Data", "Immuta"], ["immuta", "LakeFS", "  "])).toEqual([
      "VAST Data",
      "Immuta",
      "LakeFS",
    ]);
  });

  it("sanitizes V.I.C. PortCo suggestions to active non-selected companies and valid categories", () => {
    const active = [
      { name: "VAST Data" },
      { name: "Immuta" },
      { name: "Maven AGI" },
      { name: "LakeFS" },
    ];
    const result = sanitizePortcoSuggestions(
      [
        { name: "VAST Data", reason: "Already tagged on the event", suggestedCategory: "AI Infra" },
        { name: "Netskope", reason: "Exited company should never be suggested", suggestedCategory: "Security" },
        { name: "maven agi", reason: "Enterprise customer support AI agent platform", suggestedCategory: "ai apps" },
        { name: "Maven AGI", reason: "Duplicate suggestion" },
        { name: "LakeFS", reason: "Data version control for AI pipelines", suggestedCategory: "Made-Up Bucket" },
        { name: "Immuta", reason: "   " },
      ],
      active,
      ["vast data"],
      ["AI Infra", "AI Apps"],
    );
    expect(result).toEqual([
      {
        name: "Maven AGI",
        reason: "Enterprise customer support AI agent platform",
        suggestedCategory: "AI Apps",
      },
      {
        name: "LakeFS",
        reason: "Data version control for AI pipelines",
      },
    ]);
  });

  it("adds and removes PortCos across drafted categories without duplicating", () => {
    const cats = [
      { name: "Data & AI", description: "Core data", row: 1, column: 1, span: 2, companies: ["VAST Data"] },
      { name: "Security", description: "SecOps", row: 1, column: 3, span: 2, companies: ["Immuta"] },
    ];
    const afterAdd = addPortcoToCategory(cats, "LakeFS", "data & ai");
    expect(afterAdd[0]?.companies).toEqual(["VAST Data", "LakeFS"]);
    expect(addPortcoToCategory(afterAdd, "lakefs", "Data & AI")[0]?.companies).toEqual(["VAST Data", "LakeFS"]);
    const afterRemove = removePortcoFromCategories(afterAdd, "vast data");
    expect(afterRemove[0]?.companies).toEqual(["LakeFS"]);
    expect(afterRemove[1]?.companies).toEqual(["Immuta"]);
  });
});