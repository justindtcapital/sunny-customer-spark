import { describe, expect, it } from "vitest";
import {
  buildEventLandscapePayload,
  buildLumaCreateBody,
  buildLumaDescription,
  chunkIds,
  isEmailAllowedForNetworkCheck,
  localDateTimeToIso,
  normalizeEmailList,
} from "./event-landscape";

describe("event-landscape helpers", () => {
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
});