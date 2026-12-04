import { describe, expect, it } from "vitest";
import {
  buildDellInvestmentFacts,
  cycleInvestmentBulletMotion,
  formatInvestmentMonth,
  investmentBulletMotions,
  investmentBulletText,
  matchesInvestmentMotion,
  recentDellInvestments,
  sanitizeCompanyNotes,
  sanitizeHiddenCompanies,
  sanitizeInvestmentBullets,
  toggleRecentInvestment,
  visibleRecentInvestments,
} from "./dell-investment-summary";

describe("dell-investment-summary", () => {
  it("captures only calendar 2026 investments for companies with Sell-In / Sell-With workstreams and assigns dots", () => {
    const rows = [
      { company: "G2RL", motion: "Sell-In" as const },
      { company: "Halcyon", motion: "Sell-With" as const },
      { company: "Skan", motion: "Sell-In" as const },
      { company: "Skan", motion: "Sell-With" as const },
      { company: "OldCo", motion: "Sell-In" as const },
    ];
    const facts = buildDellInvestmentFacts(
      [
        { name: "G2RL", urid: "u-g2rl" },
        { name: "Halcyon", urid: "u-halcyon" },
        { name: "Skan", urid: "u-skan" },
        { name: "OldCo", urid: "u-old" },
        { name: "NonDellCo", urid: "u-nondell" },
      ],
      [
        { urid: "u-g2rl", company: "G2RL", fields: { "Most Recent Round Date": "2026-04-30", "Company Stage": "Seed", "DTC Investment ($M)": "4.5", "DTC Ownership": "0.12" } },
        { urid: "u-halcyon", company: "Halcyon", fields: { "Most Recent Round Date": "2026-10-26", "Company Stage": "Series C" } },
        { urid: "u-skan", company: "Skan", fields: { "Original Investment Date": "2026-05-01", "Company Stage": "Series C" } },
        { urid: "u-old", company: "OldCo", fields: { "Most Recent Round Date": "2025-11-15", "Company Stage": "Series A" } },
        { urid: "u-nondell", company: "NonDellCo", fields: { "Most Recent Round Date": "2026-09-01", "Company Stage": "Series A" } },
      ],
    );

    // Dell-facing safety: internal investment/ownership fields never appear on facts.
    for (const fact of facts) {
      expect(Object.keys(fact).sort()).toEqual(["company", "companyKey", "originalDate", "roundDate", "stage"]);
    }

    const all = recentDellInvestments(rows, facts, 2026, "Both");
    expect(all.map((x) => ({ company: x.company, motions: x.motions, date: x.date }))).toEqual([
      { company: "Halcyon", motions: ["Sell-With"], date: "2026-10-26" },
      { company: "Skan", motions: ["Sell-In", "Sell-With"], date: "2026-05-01" },
      { company: "G2RL", motions: ["Sell-In"], date: "2026-04-30" },
    ]);

    // Motion filtering includes dual-motion companies under both Sell-In and Sell-With.
    expect(recentDellInvestments(rows, facts, 2026, "Sell-In").map((x) => x.company)).toEqual(["Skan", "G2RL"]);
    expect(recentDellInvestments(rows, facts, 2026, "Sell-With").map((x) => x.company)).toEqual(["Halcyon", "Skan"]);
  });

  it("preserves investment wording and motion tags in human-edited bullets", () => {
    const cleaned = sanitizeInvestmentBullets([
      "• Follow-on investment in Halcyon Series C",
      "[Both] Skan invested in joint AI engineering",
      "  - follow-on investment in Halcyon Series C  ",
      "",
    ]);
    expect(cleaned).toEqual([
      "Follow-on investment in Halcyon Series C",
      "[Both] Skan invested in joint AI engineering",
    ]);
  });

  it("cycles bullet motion tags across neutral, Sell-In, Sell-With, and Both", () => {
    const rows = [{ company: "Skan", motion: "Sell-In" as const }, { company: "Skan", motion: "Sell-With" as const }];
    const s1 = cycleInvestmentBulletMotion("Potential Q1 extension", rows);
    expect(s1).toBe("[Sell-In] Potential Q1 extension");
    const s2 = cycleInvestmentBulletMotion(s1, rows);
    expect(s2).toBe("[Sell-With] Potential Q1 extension");
    const s3 = cycleInvestmentBulletMotion(s2, rows);
    expect(s3).toBe("[Both] Potential Q1 extension");
    const s4 = cycleInvestmentBulletMotion(s3, rows);
    expect(s4).toBe("Potential Q1 extension");
    expect(investmentBulletMotions(s3, rows)).toEqual(["Sell-In", "Sell-With"]);
    expect(investmentBulletText(s3)).toBe("Potential Q1 extension");
    expect(matchesInvestmentMotion(["Sell-In", "Sell-With"], "Sell-In")).toBe(true);
    expect(matchesInvestmentMotion([], "Sell-In")).toBe(false);
    expect(matchesInvestmentMotion([], "Both")).toBe(true);
  });

  it("formats ISO dates as UTC month/year and sanitizes company notes", () => {
    expect(formatInvestmentMonth("2026-10-30")).toBe("Oct 2026");
    expect(sanitizeCompanyNotes({ "u-1": "  Led   Series B  ", "u-2": "   " })).toEqual({ "u-1": "Led Series B" });
  });

  it("includes and excludes recent investments via hidden company keys without mutating facts", () => {
    const items = [
      { companyKey: "u-halcyon", company: "Halcyon", motions: ["Sell-With" as const], date: "2026-10-26", stage: "Series C" },
      { companyKey: "u-skan", company: "Skan", motions: ["Sell-In" as const, "Sell-With" as const], date: "2026-05-01", stage: "Series C" },
      { companyKey: "u-g2rl", company: "G2RL", motions: ["Sell-In" as const], date: "2026-04-30", stage: "Seed" },
    ];
    const hidden1 = toggleRecentInvestment([], "u-skan", false);
    expect(hidden1).toEqual(["u-skan"]);
    expect(visibleRecentInvestments(items, hidden1).map((x) => x.company)).toEqual(["Halcyon", "G2RL"]);

    const hidden2 = toggleRecentInvestment(hidden1, "u-skan", true);
    expect(hidden2).toEqual([]);
    expect(visibleRecentInvestments(items, hidden2).map((x) => x.company)).toEqual(["Halcyon", "Skan", "G2RL"]);

    expect(sanitizeHiddenCompanies([" u-skan ", "", "u-skan", "u-g2rl"])).toEqual(["u-skan", "u-g2rl"]);
  });
});