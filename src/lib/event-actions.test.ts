import { describe, expect, it } from "vitest";
import {
  buildEventRegisterTimeline,
  eventRecordId,
  formatEventContextText,
  inheritedEventUrid,
  parseEventRecordId,
  parseTaggedPeopleJson,
  sanitizeTaggedPeople,
} from "./event-actions";

describe("eventRecordId / inheritedEventUrid", () => {
  it("round-trips event record IDs", () => {
    expect(parseEventRecordId(eventRecordId("ev-123"))).toBe("ev-123");
    expect(parseEventRecordId("ws:999")).toBe("");
  });

  it("walks chained follow-ups back to their event URID", () => {
    const chain = new Map([
      ["eventfu:1", { recordId: "event:ev-123" }],
      ["followup:next:2", { recordId: "eventfu:1" }],
    ]);
    expect(inheritedEventUrid("followup:next:2", (id) => chain.get(id))).toBe("ev-123");
    expect(inheritedEventUrid("rec-other", (id) => chain.get(id))).toBe("");
  });
});

describe("sanitizeTaggedPeople / parseTaggedPeopleJson", () => {
  it("deduplicates by email or name and drops blanks", () => {
    expect(
      sanitizeTaggedPeople([
        { name: "Sarah Jenkins", email: "Sarah@PaloAlto.com", company: "Palo Alto Networks" },
        { name: "Sarah J.", email: "sarah@paloalto.com", company: "PANW" },
        { name: "  ", email: "" },
      ]),
    ).toEqual([{ name: "Sarah Jenkins", email: "sarah@paloalto.com", company: "Palo Alto Networks" }]);
  });

  it("tolerates empty or invalid JSON", () => {
    expect(parseTaggedPeopleJson("")).toEqual([]);
    expect(parseTaggedPeopleJson("not-json")).toEqual([]);
  });
});

describe("buildEventRegisterTimeline", () => {
  it("merges register rows with live follow-up completion, My Actions completions, and legacy notes", () => {
    const timeline = buildEventRegisterTimeline({
      eventUrid: "ev-1",
      actions: [
        {
          id: "evact:1",
          eventUrid: "ev-1",
          eventName: "RSA 2026",
          date: "2026-12-03",
          author: "Chris Falloon",
          note: "Confirmed dinner venue with Sarah",
          people: [{ name: "Sarah Jenkins", email: "sarah@panw.com", company: "Palo Alto Networks" }],
          followUpId: "eventfu:1",
          followUpTitle: "Send final guest list",
          followUpDue: "2026-12-10",
          followUpOwner: "Chris Falloon",
          createdAt: "2026-12-03T15:00:00Z",
        },
      ],
      activities: [
        {
          activityId: "eventfu:1",
          recordId: "event:ev-1",
          date: "2026-12-10",
          track: "Follow-up",
          type: "follow-up",
          title: "Send final guest list",
          portco: "",
          person: "Sarah Jenkins",
          owner: "Chris Falloon",
          summary: "Confirmed dinner venue with Sarah",
          createdAt: "2026-12-03T15:00:00Z",
          resolved: true,
          resolvedAt: "2026-12-04T10:00:00Z",
        },
        {
          activityId: "followup:next:2",
          recordId: "eventfu:1",
          date: "2026-12-15",
          track: "Follow-up",
          type: "follow-up",
          title: "Confirm AV setup",
          portco: "",
          person: "Sarah Jenkins",
          owner: "Chris Falloon",
          summary: "After 'Send final guest list' — venue asked for slides",
          createdAt: "2026-12-04T10:05:00Z",
          resolved: false,
        },
      ],
      legacyNotes: "Old RSA planning note",
      legacyActionsNeeded: "Book private room",
    });

    expect(timeline.map((t) => t.id)).toEqual([
      "act:followup:next:2",
      "evact:1",
      "legacy:actions:ev-1",
      "legacy:notes:ev-1",
    ]);
    expect(timeline[1]?.resolved).toBe(true);
    expect(timeline[0]?.followUpTitle).toBe("Confirm AV setup");
    expect(timeline[2]?.note).toBe("Book private room");
    expect(timeline[3]?.note).toBe("Old RSA planning note");
  });
});

describe("formatEventContextText", () => {
  it("includes event metadata, attendees, and recent log entries", () => {
    const text = formatEventContextText(
      {
        name: "RSA 2026",
        start: "2026-04-28",
        end: "2026-05-01",
        location: "San Francisco",
        status: "Confirmed",
        dtcStatus: "Confirmed",
        portcos: ["Halcyon"],
        partners: ["Trace3"],
        notes: "",
        actionsNeeded: "",
      },
      [{ name: "Sarah Jenkins", email: "sarah@panw.com", status: "Registered" }],
      [{ date: "2026-12-03", author: "Chris Falloon", note: "Spoke on sponsorship", people: [{ name: "Sarah Jenkins", email: "sarah@panw.com", company: "PANW" }] }],
    );
    expect(text).toContain("Event: RSA 2026");
    expect(text).toContain("San Francisco");
    expect(text).toContain("Sarah Jenkins (Registered)");
    expect(text).toContain("Spoke on sponsorship");
  });
});
describe("collapseEventActionRows", () => {
  const base = ["evact:1", "ev-1", "RSA", "2026-12-01", "Julia Beech", "First wording", "", "fu:1", "Call back", "2026-12-05", "Julia Beech", "2026-12-01T10:00:00.000Z"];
  const edit = (note: string, by: string, at: string, event = "ev-1") => ["evact:1", event, "RSA", "2026-12-01", "Julia Beech", note, "", "", "", "", "", "2026-12-01T10:00:00.000Z", by, at];

  it("shows the newest edit and keeps the entry's follow-up and author", async () => {
    const { collapseEventActionRows } = await import("./event-actions");
    const out = collapseEventActionRows([base, edit("Second", "Chris Falloon", "2026-12-02T09:00:00.000Z"), edit("Third", "Julia Beech", "2026-12-03T09:00:00.000Z")]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ note: "Third", editedBy: "Julia Beech", author: "Julia Beech", followUpId: "fu:1", followUpTitle: "Call back" });
  });

  it("ignores retried duplicates and edits aimed at another event", async () => {
    const { collapseEventActionRows } = await import("./event-actions");
    const out = collapseEventActionRows([base, [...base.slice(0, 5), "Retry copy", ...base.slice(6)], edit("Wrong event", "Chris Falloon", "2026-12-02T09:00:00.000Z", "ev-2")]);
    expect(out[0]?.note).toBe("First wording");
    expect(out[0]?.editedAt).toBeUndefined();
  });
});

describe("eventActionTrailSummary", () => {
  it("rebuilds the profile copy from the edited note and keeps the next step", async () => {
    const { eventActionTrailSummary, eventActionTrailRef } = await import("./event-actions");
    expect(eventActionTrailSummary({ eventName: "RSA", note: " Second wording ", followUpTitle: "Call back", followUpDue: "2026-12-05" }))
      .toBe("[Event: RSA] — Second wording — Next step: Call back (due 2026-12-05)");
    expect(eventActionTrailSummary({ eventName: "RSA", note: "Only a note" })).toBe("[Event: RSA] — Only a note");
    expect(eventActionTrailRef("evact:1")).toBe("event-action:evact:1");
  });
});
