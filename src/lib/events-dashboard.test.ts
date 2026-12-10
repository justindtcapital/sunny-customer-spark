import { describe, expect, it } from "vitest";
import { activePortcos, audienceBreakdown, dimKey, eventViewOf, eventViewRelevant, followUpSummary, portcosWithoutEvents, eventBreakdowns, eventCity, eventKeyMetrics, eventsInRollingScope, eventsInScope, monthlyByBroadRolling, monthlyByType, rollingMonths } from "./events-dashboard";
import type { PlannerEvent } from "./event-planner";

const ev = (urid: string, start: string, subcategory: string, extra: Partial<PlannerEvent> = {}) =>
  ({ urid, name: urid, start, end: start, subcategory, location: "", portcos: [], sectors: [], ...extra }) as PlannerEvent;

const events = [
  ev("a", "2026-03-04", "Other", { location: "Austin, TX", portcos: ["VAST Data"], sectors: ["Data/AI"] }),
  ev("b", "2026-03-20", "Vation Briefs", { location: "Austin", portcos: ["VAST Data", "MavenAGI"] }),
  ev("c", "2026-07-01", "", { location: "Zoom" }),
  ev("d", "2025-03-01", "Other"),
];

describe("events dashboard", () => {
  it("counts a March event only under March and its type", () => {
    const rows = monthlyByType(events, 2026);
    expect(rows[2].total).toBe(2);
    expect(rows[2]["Other"]).toBe(1);
    expect(rows[2].Unassigned).toBe(1); // Vation Briefings only exists once Vation is added as a partner
    expect(rows[6].Unassigned).toBe(1);
    expect(rows.reduce((n, r) => n + r.total, 0)).toBe(3);
  });
  it("filters breakdowns to the selected month", () => {
    const b = eventBreakdowns(eventsInScope(events, 2026, 2), [
      { eventUrid: "a", email: "x@y.com" }, { eventUrid: "a", email: "X@y.com" }, { eventUrid: "c", email: "z@y.com" },
    ] as never);
    expect(b.perPortco).toEqual([{ label: "VAST Data", value: 2 }, { label: "MavenAGI", value: 1 }]);
    expect(b.perCity).toEqual([{ label: "Austin", value: 2 }]);
    expect(b.attendeesPerEvent).toEqual([{ label: "a", value: 1 }]);
  });
  it("groups virtual locations", () => {
    expect(eventCity("Zoom")).toBe("Virtual");
  });
});

describe("rolling events window", () => {
  const dated = [
    ev("before", "2026-05-31", "Other"),
    ev("first", "2026-06-01", "Other"),
    ev("today", "2026-12-10", "Other"),
    ev("last", "2027-06-30", "Other"),
    ev("after", "2027-07-01", "Other"),
  ];

  it("shows six months on either side of the current month", () => {
    const months = rollingMonths("2026-12-10");
    expect(months).toHaveLength(13);
    expect(months[0]?.key).toBe("2026-06");
    expect(months[6]?.key).toBe("2026-12");
    expect(months[12]?.key).toBe("2027-06");
  });

  it("includes both boundary months and excludes events outside them", () => {
    const rows = monthlyByBroadRolling(dated, "2026-12-10");
    expect(rows.reduce((sum, row) => sum + row.total, 0)).toBe(3);
    expect(rows[0]?.total).toBe(1);
    expect(rows[6]?.total).toBe(1);
    expect(rows[12]?.total).toBe(1);
    expect(eventsInRollingScope(dated, "2026-12-10", null).map((event) => event.urid)).toEqual(["first", "today", "last"]);
  });

  it("focuses breakdowns on the selected rolling month", () => {
    expect(eventsInRollingScope(dated, "2026-12-10", 6).map((event) => event.urid)).toEqual(["today"]);
  });
});

describe("partner categories on the dashboard", () => {
  it("counts an added partner briefing under its own type", async () => {
    const { eventTypesFor } = await import("./events-dashboard");
    const types = eventTypesFor([{ partner: "Vation", row: "Briefings", color: "amber" }]);
    const rows = monthlyByType(events, 2026, types);
    expect(rows[2]["Vation Briefings"]).toBe(1);
    expect(types.find((t) => t.name === "Vation Briefings")?.color).toBe("amber");
  });
});

describe("event key metrics", () => {
  const today = "2026-12-10";
  const list = [
    ev("done", "2026-10-05", "Other", { dtcStatus: "Completed", portcos: ["VAST Data"], location: "Austin, TX", networkCount: 0 }),
    ev("older", "2026-03-05", "Other", { dtcStatus: "Completed", networkCount: 2 }),
    ev("next", "2027-02-01", "Other", { dtcStatus: "Confirmed", portcos: ["MavenAGI"] }),
    ev("maybe", "2027-03-01", "Other", { dtcStatus: "Potential" }),
    ev("no", "2027-03-02", "Other", { dtcStatus: "Declined", portcos: ["Akka"] }),
  ];
  const people = [
    { eventUrid: "done", email: "a@x.com", status: "Attended" },
    { eventUrid: "done", email: "b@x.com", status: "Attended" },
    { eventUrid: "done", email: "c@x.com", status: "Registered" },
    { eventUrid: "done", email: "d@x.com", status: "Invited" },
  ] as never;
  const m = eventKeyMetrics(list, people, today, ["VAST Data", "MavenAGI", "Akka", "Other Co"]);

  it("splits completed history from what is still being planned", () => {
    expect(m.past.completed).toBe(1);
    expect(m.past.attendees).toBe(3);
    expect(m.planning).toEqual({ confirmed: 1, considering: 0, potential: 1, total: 2 });
  });
  it("counts PortCo coverage over official companies, never declined events", () => {
    expect(m.coverage).toEqual({ covered: 2, total: 4, rate: 0.5, past: 1, upcoming: 1 });
  });
  it("measures conversion as attended out of everyone invited", () => {
    expect(m.conversion).toEqual({ attended: 2, invited: 4, rate: 0.5 });
  });
  it("compares average attendees with the six months before", () => {
    expect(m.attendeeGrowth).toEqual({ recent: 3, prior: 2, rate: 0.5 });
  });
});

describe("tile views", () => {
  const today = "2026-12-10";
  const list = [
    ev("done", "2026-10-05", "Other", { dtcStatus: "Completed", partners: ["Vation"], portcos: ["VAST Data"] }),
    ev("quiet", "2026-11-02", "Other", { dtcStatus: "Completed" }),
    ev("next", "2027-02-01", "Other", { dtcStatus: "Confirmed" }),
  ];
  const ctx = { today, officialPortcos: ["VAST Data", "MavenAGI"], headcount: () => 0, followed: new Set<string>() };

  it("opens the first tile when the link names no known view", () => {
    expect(eventViewOf("planning")).toBe("planning");
    expect(eventViewOf("nonsense")).toBe("completed");
    expect(eventViewOf(undefined)).toBe("completed");
  });

  it("dims events outside the chosen tile without changing the month total", () => {
    const rows = monthlyByBroadRolling(list, today, eventViewRelevant("partners", ctx));
    const oct = rows.find((r) => r.key === "2026-10"), nov = rows.find((r) => r.key === "2026-11");
    expect(oct?.["Uncategorised"]).toBe(1);
    expect(nov?.["Uncategorised"]).toBe(0);
    expect(nov?.[dimKey("Uncategorised")]).toBe(1);
    expect(nov?.total).toBe(1);
  });

  it("treats only events still ahead as planning", () => {
    expect(list.filter(eventViewRelevant("planning", ctx)).map((e) => e.urid)).toEqual(["next"]);
  });

  it("counts an event as followed up only when an action is logged on or after it", () => {
    const s = followUpSummary(list.slice(0, 2), [
      { eventUrid: "done", date: "2026-10-06", followUp: true },
      { eventUrid: "quiet", date: "2026-10-20", followUp: false }, // planning note before the event
    ]);
    expect(s.followed.map((e) => e.urid)).toEqual(["done"]);
    expect(s.missing.map((e) => e.urid)).toEqual(["quiet"]);
    expect(s.rate).toBe(0.5);
    expect(s.scheduled).toBe(1);
  });

  it("lists PortCos named on no event", () => {
    expect(portcosWithoutEvents(list, ctx.officialPortcos)).toEqual(["MavenAGI"]);
  });

  it("finds people at more than one event and leaves out invitees", () => {
    const a = audienceBreakdown(list, [
      { eventUrid: "done", email: "a@x.com", name: "Ann", kind: "Network", status: "Attended" },
      { eventUrid: "quiet", email: "A@x.com", name: "Ann", kind: "Network", status: "Attended" },
      { eventUrid: "done", email: "b@x.com", name: "Bo", kind: "Prospect", status: "Invited" },
    ] as never);
    expect(a.repeat).toEqual([{ label: "Ann", value: 2 }]);
    expect(a.perKind).toEqual([{ label: "Network", value: 2 }]);
    expect(a.people).toBe(1);
  });

  it("measures coverage against active companies only", () => {
    const active = activePortcos(["VAST Data", "MavenAGI", "Gone Co"], ["gone co "]);
    expect(active).toEqual(["VAST Data", "MavenAGI"]);
    const m = eventKeyMetrics(list, [], today, active);
    expect(m.coverage).toMatchObject({ covered: 1, total: 2, rate: 0.5 });
  });
});
