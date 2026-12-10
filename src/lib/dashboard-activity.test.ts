import { describe, expect, it } from "vitest";
import { activityDetails, computeScopeActivity } from "./dashboard-activity";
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
  );
  it("lists exactly the records each bar counts", () => {
    for (const series of ["introductions", "connections", "interactions", "events"] as const) {
      for (const m of a.monthly) expect(activityDetails(a.details, series, m.month)).toHaveLength(m[series]);
    }
  });
  it("names the person and company for an introduction, and the event for an event", () => {
    expect(activityDetails(a.details, "introductions", "2026-10")).toEqual([
      { series: "introductions", month: "2026-10", date: "2026-10-05", title: "Jane Smith", sub: "BigCo · introduced to Acme", companyKey: "acme" },
    ]);
    expect(activityDetails(a.details, "events", null).map((d) => d.title)).toEqual(["Summit"]);
    expect(activityDetails(a.details, "introductions", null).map((d) => d.title)).toEqual(["Jane Smith"]);
  });
});
