import { describe, expect, it } from "vitest";
import { activityDay, harvestedTouches, recordedIntroductions, parseIntroducedTo, formatIntroducedTo, inferActionTracks, mergeTouches, touchCompanies, type HarvestRow } from "./portdev-touches";

const row = (p: Partial<HarvestRow>): HarvestRow => ({
  activityId: "a1", recordId: "r1", date: "2026-11-03", track: "BD", type: "meeting", title: "Call",
  portco: "Skan", person: "", owner: "Chris Falloon", summary: "", sourceUrl: "", ...p,
});
const opts = (records: Record<string, { sourceType: string; sourceId: string; title: string; date: string }> = {}, reviews: Record<string, string[]> = {}, unregistered: string[] = []) => ({
  recordOf: (id: string) => records[id],
  reviewTracksOf: (id: string) => reviews[id],
  registered: (r: HarvestRow) => !unregistered.includes(r.recordId),
});

describe("harvestedTouches", () => {
  it("counts a completed action in its own track and month", () => {
    const out = harvestedTouches([row({ activityId: "action:abc:GTM", track: "GTM", type: "follow-up" })], opts());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ track: "GTM", date: "2026-11-03", company: "Skan" });
  });

  it("never counts scheduled reminders or untagged actions", () => {
    const out = harvestedTouches([
      row({ activityId: "followup:1", track: "Follow-up", type: "follow-up" }),
      row({ activityId: "x2", track: "BD", type: "follow-up" }),
      row({ activityId: "action:none", track: "" }),
    ], opts());
    expect(out).toEqual([]);
  });

  it("counts a reviewed meeting note once per chosen track, not once per extracted item", () => {
    const records = { n1: { sourceType: "granola", sourceId: "g", title: "Skan sync", date: "2026-11-05" } };
    const rows = [
      row({ activityId: "i1", recordId: "n1", track: "Meeting – Granola", type: "discussion", title: "Item one" }),
      row({ activityId: "i2", recordId: "n1", track: "Meeting – Granola", type: "status update", title: "Item two" }),
    ];
    const out = harvestedTouches(rows, opts(records, { n1: ["BD", "GTM"] }));
    expect(out.map((a) => a.track).sort()).toEqual(["BD", "GTM"]);
    expect(out[0]?.name).toBe("Skan sync");
    expect(harvestedTouches(rows, opts(records))).toEqual([]);
  });

  it("leaves out alias email nobody has confirmed", () => {
    const records = { e1: { sourceType: "gmail-bd", sourceId: "t1", title: "FW: intro", date: "2026-11-05" } };
    const rows = [row({ recordId: "e1" })];
    expect(harvestedTouches(rows, opts(records, {}, ["e1"]))).toEqual([]);
    expect(harvestedTouches(rows, opts(records))[0]?.gid).toBe("gmail-t1");
  });

  it("reads spreadsheet day serials as dates", () => {
    expect(activityDay("46279")).toBe("2026-09-14");
    expect(activityDay("2026-12-01T10:00:00Z")).toBe("2026-12-01");
    expect(activityDay("")).toBe("");
  });
});

describe("mergeTouches", () => {
  it("counts an item once when it is in both the older log and the saved records", () => {
    const legacy = [{ gid: "123", track: "BD" as const, name: "Maven BD Call", date: "2026-10-08", completed: true }];
    const harvested = harvestedTouches([
      row({ activityId: "h1", recordId: "asana-123", date: "2026-10-08", title: "Maven BD Call" }),
      row({ activityId: "h2", recordId: "asana-999", date: "2026-10-08", title: "maven bd call " }),
      row({ activityId: "action:new", date: "2026-11-20", title: "Sent deck" }),
    ], opts());
    const out = mergeTouches(legacy, harvested);
    expect(out.map((a) => a.name)).toEqual(["Sent deck", "Maven BD Call"]);
  });
});

describe("inferActionTracks", () => {
  it("uses the linked workstream first, then the reviewed note, then the mailbox", () => {
    expect(inferActionTracks({ workstreamSegment: "GTM", reviewTracks: ["BD"], sourceType: "gmail-bd" })).toEqual(["GTM"]);
    expect(inferActionTracks({ workstreamSegment: "Other", reviewTracks: ["BD", "GTM"] })).toEqual(["BD", "GTM"]);
    expect(inferActionTracks({ priorTrack: "BD" })).toEqual(["BD"]);
    expect(inferActionTracks({ sourceType: "gmail-gtm" })).toEqual(["GTM"]);
    expect(inferActionTracks({ sourceType: "granola", reviewTracks: ["Network"] })).toEqual([]);
  });
});

describe("recordedIntroductions", () => {
  it("counts each company introduced to each network person", () => {
    const rows = [row({ activityId: "i1", recordId: "n1", type: "introduction", portco: "A, B, C", person: "Pat Lee, Chris Falloon, Sam Roy" })];
    const out = recordedIntroductions(rows, { recordOf: () => undefined, registered: () => true, isTeammate: (n) => n === "Chris Falloon" });
    expect(out.map((i) => i.person)).toEqual(["Pat Lee", "Sam Roy"]);
    expect(out.reduce((n, i) => n + i.companies.length, 0)).toBe(6);
  });

  it("counts an introduction once per source, company and person, never reminders or unconfirmed email", () => {
    const records = { e1: { sourceType: "gmail-bd", sourceId: "t", title: "Intro", date: "2026-11-05" } };
    const rows = [
      row({ activityId: "i1", recordId: "n1", type: "introduction made", portco: "Skan, Mirantis", person: "Richard" }),
      row({ activityId: "i2", recordId: "n1", type: "introduction", portco: "Skan" }),
      row({ activityId: "i3", recordId: "n1", type: "follow-up", track: "Follow-up", title: "Intro follow-up" }),
      row({ activityId: "i4", recordId: "n2", type: "introduction", portco: "" }),
      row({ activityId: "i5", recordId: "e1", type: "introduction" }),
      row({ activityId: "i6", recordId: "n3", type: "meeting", title: "Intro call" }),
    ];
    const out = recordedIntroductions(rows, { recordOf: (id) => (records as Record<string, typeof records.e1>)[id], registered: (r) => r.recordId !== "e1" });
    expect(out).toEqual([{ date: "2026-11-03", title: "Call", person: "Richard", companies: ["Skan", "Mirantis"], typed: true }]);
  });
});

describe("teammate introductions", () => {
  it("leaves out a teammate being introduced, keeps a teammate introducing a company", () => {
    const rows = [
      row({ activityId: "i1", recordId: "n1", type: "introduction made", title: "Shane Earley Introduction", portco: "Skan, Redis", person: "Shane Earley" }),
      row({ activityId: "i2", recordId: "n2", type: "introduction made", title: "Introduction to JLL", portco: "IOTech", person: "Shane Earley", summary: "Shane introduced IOTech to JLL." }),
    ];
    const team = (n: string) => n === "Shane Earley";
    const out = recordedIntroductions(rows, { recordOf: () => undefined, registered: () => true, isTeammate: team, namesTeammate: (t) => t.includes("Shane Earley") });
    expect(out).toEqual([{ date: "2026-11-03", title: "Introduction to JLL", person: "", companies: ["IOTech"], note: "Shane introduced IOTech to JLL.", typed: true }]);
  });
});

describe("who an introduction was to", () => {
  it("reads and writes the Introduced To cell", () => {
    expect(parseIntroducedTo("Ben Cooper @ Revantage; @ JLL; Brian")).toEqual([
      { name: "Ben Cooper", company: "Revantage" }, { name: "", company: "JLL" }, { name: "Brian", company: "" },
    ]);
    expect(formatIntroducedTo([{ name: "Ben Cooper", company: "Revantage" }, { name: "", company: "JLL" }])).toBe("Ben Cooper @ Revantage; @ JLL");
  });
  it("counts each company to each captured person, with their company, even when the item names only a teammate", () => {
    const rows = [row({ activityId: "i1", recordId: "n1", type: "introduction made", title: "Introduction of multiple portfolio companies", portco: "Exotec, IOTech, OLOID", person: "Shane Earley", introducedTo: "Ben Cooper @ Revantage" })];
    const out = recordedIntroductions(rows, { recordOf: () => undefined, registered: () => true, isTeammate: (n) => n === "Shane Earley", namesTeammate: () => false });
    expect(out).toEqual([{ date: "2026-11-03", title: "Introduction of multiple portfolio companies", person: "Ben Cooper", company: "Revantage", companies: ["Exotec", "IOTech", "OLOID"], typed: true }]);
  });
  it("counts two people as two, and a company with no named person once", () => {
    const rows = [
      row({ activityId: "i1", recordId: "n1", type: "introduction", portco: "Sycamore", introducedTo: "Ann Lee @ Dell; Raj Roy @ Dell" }),
      row({ activityId: "i2", recordId: "n2", type: "introduction", portco: "IOTech", introducedTo: "@ JLL" }),
    ];
    const out = recordedIntroductions(rows, { recordOf: () => undefined, registered: () => true });
    expect(out.map((i) => [i.person, i.company, i.companies.length])).toEqual([["Ann Lee", "Dell", 1], ["Raj Roy", "Dell", 1], ["", "JLL", 1]]);
  });
});

describe("touchCompanies", () => {
  it("splits a multi-company tag", () => {
    expect(touchCompanies("Sycamore, MavenAGI; Skan")).toEqual(["Sycamore", "MavenAGI", "Skan"]);
  });
});

describe("links from any saved record", () => {
  const opts = { recordOf: () => undefined, registered: () => true, isTeammate: (n: string) => n === "Chris Falloon" };
  it("takes a completed action or a meeting naming a company and an outside person, not a reminder", () => {
    const rows = [
      row({ activityId: "action:1", recordId: "", type: "follow-up", track: "BD", title: "Follow-up: Security Investments", portco: "Cequence, Terra", person: "Ashlyn Lackey" }),
      row({ activityId: "m1", recordId: "n1", type: "meeting held", portco: "Skan", person: "Cathy Arledge, Chris Falloon" }),
      row({ activityId: "r1", recordId: "n2", type: "follow-up", track: "Follow-up", portco: "Skan", person: "Pat Lee" }),
    ];
    const out = recordedIntroductions(rows, opts);
    expect(out.map((i) => [i.person, i.companies, i.typed])).toEqual([["Ashlyn Lackey", ["Cequence", "Terra"], false], ["Cathy Arledge", ["Skan"], false]]);
  });
  it("ignores ordinary activity naming nobody outside, and a sentence in the person field", () => {
    const rows = [
      row({ activityId: "m1", recordId: "n1", type: "meeting held", portco: "Skan", person: "Chris Falloon" }),
      row({ activityId: "action:2", recordId: "", type: "logged-action", portco: "Savant", person: "Follow up: Set up a three-way call with chitrang once Pamela has reviewed the documents." }),
    ];
    expect(recordedIntroductions(rows, opts)).toEqual([]);
  });
  it("reads a work email as a name and drops a company named as a person", () => {
    const rows = [row({ activityId: "m1", recordId: "n1", type: "meeting held", portco: "MaxIQ, Druva", person: "MaxIQ, matt.dunfee@dell.com, Tom / Julie" })];
    expect(recordedIntroductions(rows, opts).map((i) => i.person)).toEqual(["Matt Dunfee"]);
  });
});
