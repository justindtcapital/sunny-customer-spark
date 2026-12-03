import { describe, expect, it } from "vitest";
import { canCompletePartnerReminder, closePartnerReminder, partnerCompletionReminder } from "./partner-completion";
import type { HomeReminder } from "./home-momentum";

const reminder: HomeReminder = { id: "list-7", activityId: "activity-42", person: "Troy Cogburn", company: "Trace3", owner: "Julia Beech", due: "2026-12-04", source: "Notes", summary: "Send the deck" };

describe("partner completion uses the existing selected record", () => {
  it("completes the exact activity and reopens that same activity on Undo", async () => {
    const calls: unknown[] = [];
    const writes = { activity: async (id: string, resolved: boolean) => { calls.push([id, resolved]); return true; }, flag: async () => false, note: async () => false };
    expect(await closePartnerReminder(reminder, true, writes)).toBe(true);
    expect(await closePartnerReminder(reminder, false, writes)).toBe(true);
    expect(calls).toEqual([["activity-42", true], ["activity-42", false]]);
  });
  it("keeps Network completion on the exact original contact note", async () => {
    const calls: unknown[] = [];
    const r: HomeReminder = { ...reminder, activityId: "", source: "Network", email: "troy@trace3.com", originalNote: "Exact note", date: "2026-12-01" };
    await closePartnerReminder(r, true, { activity: async () => false, flag: async () => false, note: async (...args) => { calls.push(args); return true; } });
    expect(calls).toEqual([["troy@trace3.com", "Exact note", "2026-12-01", true]]);
  });
  it("does not write unsupported campaign reminders", async () => {
    let writes = 0;
    const r: HomeReminder = { ...reminder, activityId: "", source: "Campaign" };
    expect(canCompletePartnerReminder(r)).toBe(false);
    expect(await closePartnerReminder(r, true, { activity: async () => { writes++; return true; }, flag: async () => { writes++; return true; }, note: async () => { writes++; return true; } })).toBe(false);
    expect(writes).toBe(0);
  });
  it("propagates failed saves instead of reporting completion", async () => {
    expect(await closePartnerReminder(reminder, true, { activity: async () => false, flag: async () => true, note: async () => true })).toBe(false);
  });
  it("keeps follow-up scheduling chained to the selected informational source", () => {
    const next = partnerCompletionReminder({ kind: "step", context: { sourceKind: "note", sourceId: "partner-step:note-9:2", title: "Intro Sycamore", people: [], portcos: ["Sycamore"], text: "", focusCompany: "Trace3" } }, "Chris Falloon");
    expect(next.id).toBe("partner-step:note-9:2");
    expect(next.owner).toBe("Chris Falloon");
    expect(next.company).toBe("Sycamore");
    expect(next.activityId).toBeUndefined();
  });
});