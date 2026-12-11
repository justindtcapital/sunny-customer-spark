import { describe, expect, it } from "vitest";
import { activePortcos, attendeeIndex, eventViewOf, portcosWithoutEvents, eventsStatusChart, partnersChart, portcosChart, networkChart, eventFunnel, funnelSummary, funnelChart, networkMix, outreachChart, outreachSummary, campaignCoverage, splitBars, portcosByPriority, eventWindows, outreachWeeks, NETWORK_SERIES, PROSPECT_SERIES, NEW_SERIES, eventBreakdowns, eventCity, eventKeyMetrics, eventsInRollingScope, eventsInScope, monthlyByBroadRolling, monthlyByType, rollingMonths } from "./events-dashboard";
import { eventHeadcount, type PlannerEvent } from "./event-planner";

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
    expect(m.planning).toEqual({ confirmed: 1, considering: 0, potential: 1, total: 1 }); // planned = confirmed + considering, never potential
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
    ev("done", "2026-10-05", "Other", { dtcStatus: "Completed", partners: ["Vation"], portcos: ["VAST Data"], networkCount: 20, targetAttendees: 12, location: "Austin, TX" }),
    ev("quiet", "2026-10-20", "Other", { dtcStatus: "Completed", portcos: ["VAST Data", "Gone Co"], location: "Zoom", networkCount: 5 }),
    ev("soon", "2027-01-12", "Other", { dtcStatus: "Considering", partners: ["Vation", "GBI"], portcos: ["Tetrate"], targetAttendees: 20, location: "Austin" }),
    ev("next", "2027-02-01", "Other", { dtcStatus: "Potential", partners: ["GBI"], portcos: ["MavenAGI"] }),
    ev("no", "2027-02-02", "Other", { dtcStatus: "Declined", partners: ["GBI"] }),
  ];
  const month = (rows: { key?: string }[], key: string) => rows.find((r) => r.key === key) as Record<string, number> | undefined;
  const w = eventWindows(list, today);

  it("opens the Events tile when the link names no known view", () => {
    expect(eventViewOf("funnel")).toBe("funnel");
    expect(eventViewOf("network")).toBe("people"); // old links to the merged tiles still open
    expect(eventViewOf("attendees")).toBe("people");
    expect(eventViewOf("planning")).toBe("events");
    expect(eventViewOf(undefined)).toBe("events");
  });

  it("plans only confirmed and considering events, never potential ones", () => {
    expect(w.planned.map((e) => e.urid)).toEqual(["soon"]);
    expect(w.ahead.map((e) => e.urid)).toEqual(["soon", "next"]);
  });

  it("draws events by status and leaves declined ones out", () => {
    const c = eventsStatusChart(list, today);
    expect(month(c.rows, "2026-10")?.["Completed"]).toBe(2);
    expect(month(c.rows, "2027-02")?.["Potential"]).toBe(1);
    expect(month(c.rows, "2027-02")?.["total"]).toBe(1);
    expect(c.series.map((s) => s.key)).toEqual(["Completed", "Considering", "Potential"]);
  });

  it("gives every partner its own series and leaves potential events out", () => {
    const c = partnersChart(list, today);
    expect(c.series.map((s) => s.key)).toEqual(["Vation", "GBI"]);
    expect(month(c.rows, "2027-01")).toMatchObject({ Vation: 1, GBI: 1 });
    expect(month(c.rows, "2027-02")?.["total"]).toBe(0);
  });

  it("counts each active PortCo once a month under its own domain, without potential events", () => {
    const c = portcosChart(list, today, ["VAST Data", "MavenAGI", "Tetrate"], { "VAST Data": "Data", MavenAGI: "AI", Tetrate: "Cloud" });
    expect(month(c.rows, "2026-10")?.["Data"]).toBe(1); // two events, one company; exited Gone Co not counted
    expect(month(c.rows, "2026-10")?.["total"]).toBe(1);
    expect(month(c.rows, "2027-01")?.["Cloud"]).toBe(1);
    expect(month(c.rows, "2027-02")?.["total"]).toBe(0);
  });

  const people = [
    { eventUrid: "done", email: "a@x.com", name: "Ann", kind: "Network", status: "Attended" },
    { eventUrid: "quiet", email: "A@x.com", name: "Ann", kind: "Network", status: "Attended" },
    { eventUrid: "done", email: "b@x.com", name: "Bo", kind: "Prospect", status: "Attended" },
    { eventUrid: "done", email: "c@x.com", name: "Cy", kind: "Guest", status: "Attended" },
    { eventUrid: "done", email: "d@x.com", name: "Di", kind: "Prospect", status: "Invited" },
  ] as never;

  it("splits people who came into in-network, new prospects and new to the network", () => {
    const c = networkChart(list, today, people);
    expect(month(c.rows, "2026-10")).toMatchObject({ [NETWORK_SERIES]: 2, [PROSPECT_SERIES]: 1, [NEW_SERIES]: 1 });
    const mix = networkMix(w.past, people);
    expect(mix).toMatchObject({ total: 3, network: 1, prospects: 1, fresh: 1 });
    expect(mix.newPerEvent).toEqual([{ label: "done", value: 2 }]);
  });

  it("keeps typed numbers out of the people chart", () => {
    const c = networkChart(list, today, people);
    expect(c.rows).toHaveLength(12);
    expect(c.rows[0]?.key).toBe("2026-01");
    expect(month(c.rows, "2026-10")?.["total"]).toBe(4); // named people only, whatever number is typed on the events
  });

  it("builds the funnel from recorded steps only", () => {
    const camps = [{ id: "f1", name: "Invite", kind: "Demand" as const, events: ["soon"], owner: "", created: "2026-11-01", status: "sent", members: 10, confirmed: 4 }];
    const sent = [{ campaignId: "f1", date: "2026-11-02" }, { campaignId: "f1", date: "2026-11-03" }, { campaignId: "f1", date: "2026-11-03" }];
    const rows = eventFunnel(list.filter((e) => ["done", "quiet", "soon"].includes(e.urid)), people, camps, sent);
    const row = (id: string) => rows.find((r) => r.event.urid === id);
    // "done" has someone marked Invited: 4 listed, 3 came, 3 attended.
    expect(row("done")).toMatchObject({ target: 12, invited: 4, outreach: 0, accepted: 3, attended: 3 });
    // "quiet" only has an attendee upload: nothing is known about invites or accepts.
    expect(row("quiet")).toMatchObject({ invited: 0, accepted: 0, attended: 1 });
    // "soon" has an outreach campaign: its members, messages and confirmed people.
    expect(row("soon")).toMatchObject({ target: 20, invited: 10, outreach: 3, accepted: 4, attended: 0 });
    // A follow-up campaign tagging a completed event adds its sent messages as the last step.
    const after = eventFunnel(list.filter((e) => e.urid === "done"), people, [{ ...camps[0]!, id: "f2", kind: "Follow-up" as const, events: [list.find((e) => e.urid === "done")!.name] }], [{ campaignId: "f2", date: "2026-10-20" }, { campaignId: "f2", date: "2026-10-21" }]);
    expect(after[0]).toMatchObject({ outreach: 0, attended: 3, followUp: 2 });
    expect(funnelSummary(after).followedUp).toEqual({ events: 1, rate: 2 / 3 });
    const sum = funnelSummary(rows);
    expect(sum.steps.map((s) => s.value)).toEqual([32, 14, 3, 7, 4, 0]);
    expect(sum.steps[0]).toEqual({ step: "Targeted capacity", value: 32, events: 2 });
    expect(sum.acceptance).toEqual({ events: 2, rate: 0.5 }); // 7 of 14
    expect(sum.showUp).toEqual({ events: 1, rate: 1 }); // only "done" recorded both accepts and attendance
    const c = funnelChart(rows, today);
    expect(c.sideBySide).toBe(true);
    expect(month(c.rows, "2026-10")).toMatchObject({ "Targeted capacity": 12, Invited: 4, Accepted: 3, Attended: 4 });
    expect(month(c.rows, "2027-01")).toMatchObject({ "Targeted capacity": 20, Invited: 10 });
  });

  const campaigns = [
    { id: "c1", name: "Out", kind: "Demand" as const, events: ["soon"], owner: "", created: "2026-11-01", status: "sent", members: 3 },
    { id: "c2", name: "Follow-up — done", kind: "Follow-up" as const, events: [], owner: "", created: "2026-10-06", status: "sent", members: 2 },
    { id: "old", name: "Old", kind: "Demand" as const, events: [], owner: "", created: "2025-01-01", status: "closed", members: 9 },
  ];
  const sends = [{ campaignId: "c1", date: "2026-11-02" }, { campaignId: "c1", date: "2026-11-03" }, { campaignId: "c2", date: "2026-10-20" }, { campaignId: "old", date: "2025-01-02" }, { campaignId: "other", date: "2026-11-02" }];

  it("charts messages by week from 60 days back to 60 days ahead", () => {
    const weeks = outreachWeeks(today);
    expect(weeks[0]?.key).toBe("2026-10-05"); // Monday of the week holding Oct 11
    expect(weeks[weeks.length - 1]?.key).toBe("2027-02-08");
    const c = outreachChart(campaigns, sends, today);
    expect(month(c.rows, "2026-11-02")?.["Demand"]).toBe(2);
    expect(month(c.rows, "2026-10-19")?.["Follow-up"]).toBe(1);
    expect(c.rows.reduce((n, r) => n + r.total, 0)).toBe(3);
    const all = outreachSummary(campaigns, sends, (d) => c.bucketOf(d) != null);
    expect(all).toMatchObject({ sent: 3, demandSent: 2, followUpSent: 1 });
    expect(all.demand.map((x) => x.id)).toEqual(["c1"]);
  });

  it("measures campaign coverage by a tagged event or the event's name in the campaign name", () => {
    expect(campaignCoverage(w.planned, campaigns, "Demand")).toMatchObject({ covered: 1, total: 1, rate: 1 });
    const follow = campaignCoverage(w.past, campaigns, "Follow-up");
    expect(follow).toMatchObject({ covered: 0, total: 2, rate: 0 }); // "done" is too short a name to match on
    // Each covered event carries its campaign's status and the numbers contacted.
    const out = campaignCoverage(w.planned, campaigns, "Demand", sends);
    expect(out).toMatchObject({ people: 3, sent: 2 });
    expect(out.rows[0]?.campaigns).toEqual([{ id: "c1", name: "Out", kind: "Demand", status: "sent", owner: "", people: 3, sent: 2, confirmed: 0 }]);
    expect(campaignCoverage([ev("Vation - London", "2026-11-04", "Other")], [{ ...campaigns[1]!, name: "Follow-up — Vation - London" }], "Follow-up").covered).toBe(1);
  });

  it("puts completed beside planned for each label", () => {
    expect(splitBars(w.past, w.planned, (e) => e.partners ?? [])).toEqual([{ label: "Vation", completed: 1, planned: 1 }, { label: "GBI", completed: 0, planned: 1 }]);
  });

  it("counts PortCos in planning by priority", () => {
    expect(portcosByPriority(w.planned, ["Tetrate", "VAST Data"], { tetrate: "1 - Needle Mover", "VAST Data": "Nurture" })).toEqual([{ label: "Needle Mover", value: 1 }]);
  });

  it("caps historical typed attendee numbers at 200 and ignores them for future events", () => {
    const head = attendeeIndex([{ eventUrid: "new", email: "a@x.com", status: "Attended" }] as never).headcount;
    expect(head(ev("old", "2026-10-07", "Other", { networkCount: 1200 }))).toBe(200);
    expect(head(ev("small", "2026-10-07", "Other", { networkCount: 150 }))).toBe(150);
    expect(head(ev("new", "2027-01-15", "Other", { networkCount: 300 }))).toBe(1);
    expect(eventHeadcount(ev("listed", "2026-10-07", "Other", { networkCount: 1200 }), 250)).toBe(250);
  });

  it("lists PortCos named on no event", () => {
    expect(portcosWithoutEvents(list, ["VAST Data", "MavenAGI", "Akka"])).toEqual(["Akka"]);
  });

  it("measures coverage against active companies only, over completed and planned events", () => {
    const active = activePortcos(["VAST Data", "MavenAGI", "Tetrate", "Gone Co"], ["gone co "]);
    expect(active).toEqual(["VAST Data", "MavenAGI", "Tetrate"]);
    expect(eventKeyMetrics(list, [], today, active).coverage).toMatchObject({ covered: 2, total: 3 }); // MavenAGI is only on a potential event
  });
});
