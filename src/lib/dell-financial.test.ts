import { describe, expect, it } from "vitest";
import {
  financialCompanies, formatCompactRevenue, formatEditableRevenue, parseRevenue,
  revenueYears, RevenueEntrySchema, RevenueNoteSchema,
  financialRowKey, visibleFinancialCompanies, toggleFinancialCompany, parseHiddenFinancialCompanies,
} from "./dell-financial";
import { dellRowsFrom, type DellWorkstreamInput } from "./dell-leverage";

const workstream = (overrides: Partial<DellWorkstreamInput>): DellWorkstreamInput => ({
  gid: "one", company: "Acme", name: "Dell", sellInStatus: "", maturity: "", category: "", dellTargets: "",
  dellStakeholders: "", fields: {}, completed: false, lastActivity: "", ...overrides,
});

describe("Dell financial review", () => {
  const selectionCompanies = [
    { key: "alpha", name: "Alpha", motion: "Sell-In" as const },
    { key: "alpha", name: "Alpha", motion: "Sell-With" as const },
    { key: "beta", name: "Beta", motion: "Sell-With" as const },
  ];
  it("deselects only the chosen company's revenue motion without changing the source list", () => {
    const company = selectionCompanies[1];
    if (!company) throw new Error("Missing company fixture");
    const hidden = toggleFinancialCompany([], company, false);
    expect(hidden).toEqual(["alpha:Sell-With"]);
    expect(visibleFinancialCompanies(selectionCompanies, hidden).map((c) => financialRowKey(c.key, c.motion))).toEqual(["alpha:Sell-In", "beta:Sell-With"]);
    expect(selectionCompanies).toHaveLength(3);
  });
  it("allows hidden companies to be selected again without duplicate exclusions", () => {
    const company = selectionCompanies[1];
    if (!company) throw new Error("Missing company fixture");
    const hidden = toggleFinancialCompany(["alpha:Sell-With"], company, false);
    expect(hidden).toEqual(["alpha:Sell-With"]);
    expect(visibleFinancialCompanies(selectionCompanies, toggleFinancialCompany(hidden, company, true))).toEqual(selectionCompanies);
  });
  it("restores saved selections and safely ignores malformed device preferences", () => {
    expect(parseHiddenFinancialCompanies('["alpha:Sell-With","alpha:Sell-With",42]')).toEqual(["alpha:Sell-With"]);
    expect(parseHiddenFinancialCompanies("invalid")).toEqual([]);
    expect(parseHiddenFinancialCompanies(null)).toEqual([]);
  });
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
    expect(parseRevenue("$1.25M")).toBe(1_250_000);
    expect(parseRevenue("450k")).toBe(450_000);
    expect(parseRevenue("2B")).toBe(2_000_000_000);
    expect(() => parseRevenue("-25")).toThrow();
    expect(() => parseRevenue("abc")).toThrow();
    expect(RevenueEntrySchema.safeParse({ companyKey: "acme", motion: "Sell-In", year: 2026, revenue: -10 }).success).toBe(false);
  });
  it("formats compact dollar amounts cleanly and keeps edit values lossless", () => {
    expect(formatCompactRevenue(null)).toBe("");
    expect(formatCompactRevenue(0)).toBe("$0");
    expect(formatCompactRevenue(850)).toBe("$850");
    expect(formatCompactRevenue(450_000)).toBe("$450K");
    expect(formatCompactRevenue(1_250_000)).toBe("$1.25M");
    expect(formatCompactRevenue(2_000_000_000)).toBe("$2B");
    expect(formatEditableRevenue(1_250_000)).toBe("1.25M");
    expect(formatEditableRevenue(450_000)).toBe("450K");
    expect(formatEditableRevenue(1234.5)).toBe("1234.5");
    expect(parseRevenue(formatEditableRevenue(1_250_000))).toBe(1_250_000);
  });
  it("validates up/down/null trend directions and short comments", () => {
    expect(RevenueNoteSchema.safeParse({ companyKey: "acme", motion: "Sell-In", year: 2026, trend: "up", comment: "Expanding BU" }).success).toBe(true);
    expect(RevenueNoteSchema.safeParse({ companyKey: "acme", motion: "Sell-With", year: 2026, trend: "down" }).success).toBe(true);
    expect(RevenueNoteSchema.safeParse({ companyKey: "acme", motion: "Sell-With", year: 2026, trend: null }).success).toBe(true);
    expect(RevenueNoteSchema.safeParse({ companyKey: "acme", motion: "Sell-In", year: 2026, trend: "flat", comment: "" }).success).toBe(false);
  });
});