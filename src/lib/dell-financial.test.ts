import { describe, expect, it } from "vitest";
import { financialCompanies, parseRevenue, revenueYears, RevenueEntrySchema } from "./dell-financial";
import { dellRowsFrom, type DellWorkstreamInput } from "./dell-leverage";

const workstream = (overrides: Partial<DellWorkstreamInput>): DellWorkstreamInput => ({
  gid: "one", company: "Acme", name: "Dell", sellInStatus: "", maturity: "", category: "", dellTargets: "",
  dellStakeholders: "", fields: {}, completed: false, lastActivity: "", ...overrides,
});

describe("Dell financial review", () => {
  it("includes Existing Sell-In and Sell-With companies once, not progressing or stalled companies", () => {
    const rows = dellRowsFrom([
      workstream({ sellInStatus: "Existing - Growing", maturity: "Existing - On Dell Paper" }),
      workstream({ gid: "two", company: "Beta", maturity: "Existing - Reference Architecture / Joint Solution", completed: true }),
      workstream({ gid: "three", company: "Gamma", sellInStatus: "Engaged / Progressing" }),
      workstream({ gid: "four", company: "Delta", maturity: "Engaged / Stalled" }),
    ]);
    expect(financialCompanies(rows, []).map((c) => [c.name, c.motion])).toEqual([["Acme", "Sell-In"], ["Acme", "Sell-With"], ["Beta", "Sell-With"]]);
  });
  it("includes an Existing company profile without workstreams and uses its stable identity", () => {
    const company = { name: "Alpha", urid: "stable-alpha", asanaFields: { "Sell-In Status": "Existing - Static" } };
    expect(financialCompanies([], [company])).toEqual([{ key: "stable-alpha", name: "Alpha", motion: "Sell-In" }]);
  });
  it("uses CY 2025 and CY 2026 year-to-date for the current 2026 review", () => {
    expect(revenueYears(new Date("2026-11-30T15:01:00Z"))).toEqual({ previous: 2025, current: 2026 });
  });
  it("keeps missing revenue blank rather than inventing zero", () => {
    expect(parseRevenue("")).toBeNull();
    expect(parseRevenue("0")).toBe(0);
  });
  it("accepts entered dollars and rejects invalid amounts", () => {
    expect(parseRevenue("$1,234.50")).toBe(1234.5);
    expect(() => parseRevenue("-25")).toThrow();
    expect(() => parseRevenue("abc")).toThrow();
    expect(RevenueEntrySchema.safeParse({ companyKey: "acme", motion: "Sell-In", year: 2026, revenue: -10 }).success).toBe(false);
  });
});