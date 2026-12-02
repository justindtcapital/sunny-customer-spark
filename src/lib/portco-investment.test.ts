import { describe, expect, it } from "vitest";
import { investmentDate, matchesInvestmentFilters, missingInvestmentFields, roundFieldsFromSource } from "./portco-investment";
import { PROFILE_FIELD_DEFS, storedValueFor } from "./portco-fields-schema";
describe("investment records", () => {
  it("keeps original and most recent DTC investment dates empty when only a round date is known", () => {
    const fields = roundFieldsFromSource(["MR Round Date"], ["2026-07-02"]);
    expect(fields["Most Recent Round Date"]).toBe("2026-07-02");
    expect(fields["Original Investment Date"]).toBeUndefined();
    expect(fields["Most Recent Investment Date"]).toBeUndefined();
    for (const name of ["Original Investment Date", "Most Recent Investment Date"]) {
      const def = PROFILE_FIELD_DEFS.find(d => d.name === name);
      if (!def) throw Error("Missing investment field");
      expect(storedValueFor(def, "")).toBe("");
      expect(storedValueFor(def, "2025-02-20")).toBe("2025-02-20");
    }
  });
  it("preserves existing financial records while filling available gaps", () => {
    expect(missingInvestmentFields({ "DTC Investment ($M)": "12" }, { "DTC Investment ($M)": "13", "Most Recent Round Date": "2026-07-02" })).toEqual({ "Most Recent Round Date": "2026-07-02" });
  });
  it("converts source dollars in thousands and percentage ownership correctly", () => {
    const f = roundFieldsFromSource(["Total DTC Invested ($k)", "Ownership % FD", "Total Value ($K)"], ["$12,500", "6.12%", "$61"]);
    expect(f["DTC Investment ($M)"]).toBe("12.5");
    expect(f["DTC Ownership"]).toBe("0.061200000000000004");
    expect(f["Total Value ($k)"]).toBe("61");
  });
  it("combines phase, round year and original investment year without treating a follow-on round as the original investment", () => {
    const f = { "Company Stage": "Series A", "Most Recent Round Date": "2026-07-02", "Original Investment Date": "2022-02-01" };
    expect(matchesInvestmentFilters(f, "Series A", "2026", "2022")).toBe(true);
    expect(matchesInvestmentFilters(f, "Seed", "2026", "2022")).toBe(false);
    expect(matchesInvestmentFilters(f, "Series A", "2026", "2026")).toBe(false);
  });
  it("supports Pre-Seed alongside Seed, Series A and Series B", () => {
    const def = PROFILE_FIELD_DEFS.find(d => d.name === "Company Stage");
    if (!def) throw Error("Missing phase");
    for (const phase of ["Pre-Seed", "Seed", "Series A", "Series B"]) expect(storedValueFor(def, phase)).toBe(phase);
  });
  it("rejects impossible dates", () => expect(() => investmentDate("2026-02-30")).toThrow());
});