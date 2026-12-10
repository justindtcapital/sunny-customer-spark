import { describe, expect, it } from "vitest";
import { DEFAULT_EXCLUSIONS, EMPTY_FACETS, nextFacetState, facetOptions, isActiveWorkstream, isDellWorkstream, matchesFacets, portcoKpis, portdevCoverage, sortWorkstreams } from "./portco-dashboard";

const point = (key: string, over: Partial<{ stage: string; investor: string; sectors: string[]; priority: string }> = {}) => ({
  key, name: key.toUpperCase(), stage: "Series A", investor: "Nina", sectors: ["Security"], priority: "2 - Nurture", ...over,
});
const ws = (companyKey: string, over: Record<string, unknown> = {}) => ({
  companyKey, company: companyKey, name: "Stream", segment: "BD" as const, completed: false, workstreamStatus: "Working to Complete",
  workstreamPriority: "2 - Medium", sellInStatus: "", maturity: "", gtmMaturity: "", category: "", ...over,
});

describe("priority filter order", () => {
  it("lists Needle Mover, then Nurture, then Back Burner", () => {
    const pts = ["Back Burner", "Nurture", "1 - Needle Mover"].map((priority, i) => point(`c${i}`, { priority }));
    expect(facetOptions(pts, {}).priorities.map((o) => o.value)).toEqual(["Needle Mover", "Nurture", "Back Burner"]);
  });
});

describe("PortCo dashboard filters", () => {
  const fields = { "Most Recent Round Date": "2026-03-01", "Original Investment Date": "2021-06-15" };
  it("shows every company when nothing is selected", () => {
    expect(matchesFacets(point("a"), fields, EMPTY_FACETS)).toBe(true);
  });
  it("matches any selected choice within a filter and requires every filter in use", () => {
    expect(matchesFacets(point("a"), fields, { ...EMPTY_FACETS, investors: ["Bevan", "Nina"] })).toBe(true);
    expect(matchesFacets(point("a"), fields, { ...EMPTY_FACETS, investors: ["Nina"], roundYears: ["2025"] })).toBe(false);
    expect(matchesFacets(point("a"), fields, { ...EMPTY_FACETS, roundYears: ["2026"], originalYears: ["2021"], priorities: ["Nurture"] })).toBe(true);
  });
  it("leaves exited companies out by default, by phase or by priority, until they are turned back on", () => {
    expect(matchesFacets(point("a"), fields, EMPTY_FACETS, DEFAULT_EXCLUSIONS)).toBe(true);
    expect(matchesFacets(point("a", { stage: "Exited" }), fields, EMPTY_FACETS, DEFAULT_EXCLUSIONS)).toBe(false);
    expect(matchesFacets(point("a", { priority: "Exited" }), fields, EMPTY_FACETS, DEFAULT_EXCLUSIONS)).toBe(false);
    expect(matchesFacets(point("a", { stage: "Exited" }), fields, EMPTY_FACETS, EMPTY_FACETS)).toBe(true);
  });
  it("lets an excluded choice win over a ticked one, and cycles empty, ticked, excluded", () => {
    const both = point("a", { sectors: ["Security", "Data"] });
    expect(matchesFacets(both, fields, { ...EMPTY_FACETS, domains: ["Security"] }, { ...EMPTY_FACETS, domains: ["Data"] })).toBe(false);
    expect([nextFacetState("off"), nextFacetState("on"), nextFacetState("excluded")]).toEqual(["on", "excluded", "off"]);
  });
  it("lists Exited at the bottom of the priorities", () => {
    const opts = facetOptions([point("a", { priority: "Exited" }), point("b", { priority: "3 - Back-Burner" }), point("c", { priority: "1 - Needle Mover" })], {});
    expect(opts.priorities.map((o) => o.value)).toEqual(["Needle Mover", "Back-Burner", "Exited"]);
  });
  it("lists only choices present in the data, with company counts", () => {
    const opts = facetOptions([point("a"), point("b", { stage: "Seed", sectors: ["Security", "Data"] })], { a: fields, b: {} });
    expect(opts.phases).toEqual([{ value: "Seed", count: 1 }, { value: "Series A", count: 1 }]);
    expect(opts.domains).toEqual([{ value: "Data", count: 1 }, { value: "Security", count: 2 }]);
    expect(opts.roundYears).toEqual([{ value: "2026", count: 1 }]);
  });
});

describe("PortCo dashboard measures", () => {
  it("counts coverage as displayed companies with one or more active workstreams", () => {
    const k = portcoKpis(
      [point("a", { priority: "1 - Needle Mover" }), point("b", { priority: "1 - Needle Mover" }), point("c")],
      [ws("a"), ws("a", { segment: "GTM" }), ws("b", { completed: true }), ws("z")],
    );
    expect(k.companies).toBe(3);
    expect(k.activeWorkstreams).toBe(2);
    expect(k.completedWorkstreams).toBe(1);
    expect(k.covered).toBe(1);
    expect(k.whiteSpace.map((c) => c.key)).toEqual(["b", "c"]);
    expect(k.activeBySegment).toEqual({ GTM: 1, BD: 1, Other: 0 });
  });
  it("counts PortDev coverage as companies in view with BD, GTM or event activity in the trailing 12 months", () => {
    const now = Date.parse("2026-12-10");
    const c = portdevCoverage(
      new Set(["a", "b", "c", "d"]),
      [
        { track: "BD", date: "2026-11-01", companyKey: "a" },
        { track: "BD", date: "2026-10-01", companyKey: "a" },
        { track: "GTM", date: "2026-01-05", companyKey: "b" },
        { track: "GTM", date: "2025-11-30", companyKey: "c" }, // older than 12 months
        { track: "BD", companyKey: "c" }, // undated
        { track: "BD", date: "2026-11-01", companyKey: "z" }, // not in view
      ],
      { a: [{ date: "2026-06-01" }], b: [{ date: "2027-02-01" }], d: [{ date: "2026-03-03" }] },
      now,
    );
    expect(c.bd).toEqual({ covered: 1, rate: 0.25 });
    expect(c.gtm).toEqual({ covered: 1, rate: 0.25 });
    expect(c.events).toEqual({ covered: 2, rate: 0.5 });
    expect(portdevCoverage(new Set(), [], {}, now).bd.rate).toBeNull();
  });
  it("counts only active workstreams with a Dell motion as Dell workstreams", () => {
    const k = portcoKpis([point("a")], [
      ws("a", { sellInStatus: "Interested" }),
      ws("a", { segment: "GTM", category: "Dell Leverage - Sell Through" }),
      ws("a", { sellInStatus: "Interested", completed: true }),
      ws("a"),
    ]);
    expect(k.dellWorkstreams).toBe(2);
    expect(isDellWorkstream(ws("a"))).toBe(false);
  });
  it("treats No Success as closed, and Working to Complete as still active", () => {
    expect(isActiveWorkstream(ws("a", { noSuccess: true }))).toBe(false);
    expect(isActiveWorkstream(ws("a", { workstreamStatus: "Working to Complete" }))).toBe(true);
  });
  it("sorts by priority then status, and by status then priority", () => {
    const list = [
      ws("a", { name: "low-working", workstreamPriority: "3 - Low" }),
      ws("a", { name: "high-done", workstreamPriority: "1 - High", completed: true }),
      ws("a", { name: "high-early", workstreamPriority: "1 - High", workstreamStatus: "Early Conversations" }),
    ];
    expect(sortWorkstreams(list, "priority").map((w) => w.name)).toEqual(["high-early", "high-done", "low-working"]);
    expect(sortWorkstreams(list, "status").map((w) => w.name)).toEqual(["low-working", "high-early", "high-done"]);
  });
});
