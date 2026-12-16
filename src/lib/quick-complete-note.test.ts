import { describe, expect, it } from "vitest";
import { quickCompleteInput } from "./quick-complete-note";
import type { NoteInboxItem } from "@/utils/notes-inbox.server";

const person = (where: "Network" | "Prospecting" | "New" | "Team", email: string) => ({ key: email || where, suggestionId: "", name: where, email, company: "Co", where, status: "", suggestions: [] });
const item = (over: Partial<NoteInboxItem> = {}): NoteInboxItem => ({
  recordId: "r1", source: "Email", title: "Akka sync", date: "2026-12-01", portco: "Akka", summary: "", sourceUrl: "", driveUrl: "",
  saved: true, copiedToDrive: true, hasTranscript: false, safeToDelete: false, link: null,
  nextSteps: [{ who: "Chris Falloon", action: "Send deck", dueDate: "2026-12-20" }],
  people: [person("Network", "a@x.com"), person("New", "b@x.com"), person("Team", "c@x.com"), person("Prospecting", "")],
  review: null, track: "", author: "", ...over,
});

describe("quickCompleteInput", () => {
  it("registers an activity as confirmed, never skipped", () => {
    const out = quickCompleteInput(item({ track: "GTM" }), "chris", "activity");
    expect(out.status).toBe("confirmed");
    expect(out.track).toBe("GTM");
  });
  it("creates no follow-ups, contacts or new workstreams", () => {
    const out = quickCompleteInput(item({ link: { linkId: "l", workstreamGid: "", workstreamName: "Brand new", status: "suggested", confidence: "high" } }), "chris", "notes");
    expect(out.followUps).toEqual([]);
    expect(out.nextSteps).toBeUndefined();
    expect(out.addPeople).toEqual([]);
    expect(out.workstream).toBeUndefined();
  });
  it("links only people already saved with an email", () => {
    expect(quickCompleteInput(item(), "chris", "notes").linkContacts?.map((p) => p.email)).toEqual(["a@x.com"]);
  });
  it("confirms a suggested workstream only when it still exists", () => {
    const link = { linkId: "l", workstreamGid: "g1", workstreamName: "Dell AI Factory", status: "suggested", confidence: "high" };
    expect(quickCompleteInput(item({ link }), "chris", "notes", { workstreamGids: new Set(["g1"]) }).workstream).toEqual({ action: "confirm", gid: "g1", name: "Dell AI Factory" });
    expect(quickCompleteInput(item({ link }), "chris", "notes", { workstreamGids: new Set() }).workstream).toBeUndefined();
    expect(quickCompleteInput(item({ link: { ...link, status: "ignored" } }), "chris", "notes", { workstreamGids: new Set(["g1"]) }).workstream).toBeUndefined();
  });
});
