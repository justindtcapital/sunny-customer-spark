import { describe, expect, it } from "vitest";
import { workstreamTrail, type TrailActivity } from "./workstream-trail";

const act = (o: Partial<TrailActivity>): TrailActivity => ({
  activityId: "a1", recordId: "rec1", date: "2026-12-01", track: "Meeting – Granola", type: "meeting", title: "Sync", portco: "Akka",
  person: "", owner: "", summary: "", sourceUrl: "https://notes.granola.ai/d/abc", createdAt: "", ...o,
});
const run = (activities: TrailActivity[], records?: { recordId: string; textRef: string; summary: string }[]) =>
  workstreamTrail({ gid: "1", company: "Akka", segment: "GTM", activities, links: [], undone: new Set(), ...(records ? { records } : {}) });

describe("workstream trail note links", () => {
  it("opens the Drive copy of a note instead of Granola when one was saved", () => {
    const [item] = run([act({})], [{ recordId: "rec1", textRef: "FILE123", summary: "Discussed pilot" }]);
    expect(item?.url).toBe("https://drive.google.com/file/d/FILE123/view");
    expect(item?.drive).toBe(true);
    expect(item?.summary).toBe("Discussed pilot");
  });
  it("keeps the original link when there is no Drive copy", () => {
    const [item] = run([act({ summary: "Own summary" })], [{ recordId: "rec1", textRef: "", summary: "Record summary" }]);
    expect(item?.url).toBe("https://notes.granola.ai/d/abc");
    expect(item?.drive).toBe(false);
    expect(item?.summary).toBe("Own summary");
  });
});
