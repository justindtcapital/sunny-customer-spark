import { describe, expect, it } from "vitest";
import { activePortcos, audienceBreakdown, eventViewOf, portcosWithoutEvents, eventsStatusChart, partnersChart, portcosChart, attendeesChart, networkChart, networkMix, outreachChart, outreachSummary, eventsWithoutFollowUpCampaign, OTHER_PARTNERS, NETWORK_SERIES, NEW_SERIES, eventBreakdowns, eventCity, eventKeyMetrics, eventsInRollingScope, eventsInScope, monthlyByBroadRolling, monthlyByType, rollingMonths } from "./events-dashboard";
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
    ev("done", "2026-10-05", "Other", { dtcStatus: "Completed", partners: ["Vation"], portcos: ["VAST Data"], networkCount: 20 }),
    ev("quiet", "2026-10-20", "Other", { dtcStatus: "Completed", portcos: ["VAST Data", "Gone Co"], location: "Zoom", networkCount: 5 }),
    ev("next", "2027-02-01", "Other", { dtcStatus: "Potential", partners: ["GBI"], portcos: ["MavenAGI"] }),
    ev("no", "2027-02-02", "Other", { dtcStatus: "Declined", partners: ["GBI"] }),
  ];
  const month = (rows: { key?: string }[], key: string) => rows.find((r) => r.key === key) as Record<string, number> | undefined;

  it("opens the Events tile when the link names no known view", () => {
    expect(eventViewOf("network")).toBe("network");
    expect(eventViewOf("planning")).toBe("events");
    expect(eventViewOf(undefined)).toBe("events");
  });

  it("draws events by status and leaves declined ones out", () => {
    const c = eventsStatusChart(list, today);
    expect(month(c.rows, "2026-10")?.["Completed"]).toBe(2);
    expect(month(c.rows, "2027-02")?.["Potential"]).toBe(1);
    expect(month(c.rows, "2027-02")?.["total"]).toBe(1);
    expect(c.series.map((s) => s.key)).toEqual(["Completed", "Potential"]);
  });

  it("splits partner events by the top three partners and groups the rest", () => {
    const many = ["A", "A", "A", "B", "B", "C", "C", "D", "E"].map((p, i) => ev(`p${i}`, "2026-11-03", "Other", { dtcStatus: "Completed", partners: [p] }));
    const c = partnersChart(many, today);
    expect(c.series.map((s) => s.key)).toEqual(["A", "B", "C", OTHER_PARTNERS]);
    expect(month(c.rows, "2026-11")?.[OTHER_PARTNERS]).toBe(2);
  });

  it("counts each active PortCo once a month under its own domain", () => {
    const c = portcosChart(list, today, ["VAST Data", "MavenAGI"], { "VAST Data": "Data", MavenAGI: "AI" });
    expect(month(c.rows, "2026-10")?.["Data"]).toBe(1); // two events, one company; exited Gone Co not counted
    expect(month(c.rows, "2026-10")?.["total"]).toBe(1);
    expect(month(c.rows, "2027-02")?.["AI"]).toBe(1);
  });

  it("splits attendees between in-person and virtual events", () => {
    const c = attendeesChart(list, today, (e) => e.networkCount);
    expect(month(c.rows, "2026-10")).toMatchObject({ "In person": 20, Virtual: 5 });
  });

  const people = [
    { eventUrid: "done", email: "a@x.com", name: "Ann", kind: "Network", status: "Attended" },
    { eventUrid: "quiet", email: "A@x.com", name: "Ann", kind: "Network", status: "Attended" },
    { eventUrid: "done", email: "b@x.com", name: "Bo", kind: "Prospect", status: "Invited" },
    { eventUrid: "done", email: "c@x.com", name: "Cy", kind: "Guest", status: "Attended" },
  ] as never;

  it("counts invited people too when comparing network with new people", () => {
    const c = networkChart(list, today, people);
    expect(month(c.rows, "2026-10")).toMatchObject({ [NETWORK_SERIES]: 2, [NEW_SERIES]: 2 });
    expect(networkMix(list, people)).toMatchObject({ total: 3, network: 1, fresh: 2 });
  });

  const campaigns = [
    { id: "c1", name: "Out", kind: "Outreach" as const, events: ["next"], owner: "", created: "2026-11-01", status: "sent", members: 3 },
    { id: "c2", name: "Follow", kind: "Follow-up" as const, events: ["Done"], owner: "", created: "2026-10-06", status: "sent", members: 2 },
    { id: "old", name: "Old", kind: "Outreach" as const, events: [], owner: "", created: "2025-01-01", status: "closed", members: 9 },
  ];
  const sends = [{ campaignId: "c1", date: "2026-11-02" }, { campaignId: "c1", date: "2026-11-03" }, { campaignId: "c2", date: "2026-10-07" }, { campaignId: "old", date: "2025-01-02" }, { campaignId: "other", date: "2026-11-02" }];

  it("counts messages sent in the window by outreach and follow-up campaigns", () => {
    expect(month(outreachChart(campaigns, sends, today).rows, "2026-11")?.["Outreach"]).toBe(2);
    const all = outreachSummary(campaigns, sends, today);
    expect(all).toMatchObject({ sent: 3, outreachSent: 2, followUpSent: 1 });
    expect(all.outreach.map((c) => c.id)).toEqual(["c1"]);
    expect(outreachSummary(campaigns, sends, today, "2026-10").sent).toBe(1);
  });

  it("lists completed events no follow-up campaign names", () => {
    expect(eventsWithoutFollowUpCampaign(list.slice(0, 2), campaigns).map((e) => e.urid)).toEqual(["quiet"]);
  });

  it("lists PortCos named on no event", () => {
    expect(portcosWithoutEvents(list, ["VAST Data", "MavenAGI", "Tetrate"])).toEqual(["Tetrate"]);
  });

  it("finds people at more than one event and leaves out invitees", () => {
    const a = audienceBreakdown(list, people);
    expect(a.repeat).toEqual([{ label: "Ann", value: 2 }]);
    expect(a.perKind).toEqual([{ label: "Network", value: 2 }, { label: "Guest", value: 1 }]);
  });

  it("measures coverage against active companies only", () => {
    const active = activePortcos(["VAST Data", "MavenAGI", "Gone Co"], ["gone co "]);
    expect(active).toEqual(["VAST Data", "MavenAGI"]);
    expect(eventKeyMetrics(list, [], today, active).coverage).toMatchObject({ covered: 2, total: 2, rate: 1 });
  });
});
