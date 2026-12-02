import { describe, expect, it } from "vitest";
import { editQuarterBulletText, matchesQuarterMotion, quarterBulletMotion, quarterBulletText, toggleQuarterBulletMotion } from "./quarter-bullet-motion";
import { sanitizeQuarterBullets } from "./dell-leverage";

const rows = [
  { company: "Skan", motion: "Sell-In" as const, name: "Process mining", bu: "Dell - IT" },
  { company: "Skan", motion: "Sell-With" as const, name: "Joint solution", bu: "Dell - ISG" },
  { company: "G2RL", motion: "Sell-In" as const, name: "Deployment", bu: "Dell - IT" },
  { company: "Cymulate", motion: "Sell-With" as const, name: "Managed security", bu: "Dell - ISG" },
];

describe("quarterly bullet motion", () => {
  it("alternates a purple Sell-In bullet to orange Sell-With and back without changing its text", () => {
    const original = "G2RL — expansion";
    const orange = toggleQuarterBulletMotion(original, rows);
    expect(quarterBulletMotion(orange, rows)).toBe("Sell-With");
    const purple = toggleQuarterBulletMotion(orange, rows);
    expect(quarterBulletMotion(purple, rows)).toBe("Sell-In");
    expect(quarterBulletText(orange)).toBe(original);
    expect(quarterBulletText(purple)).toBe(original);
  });
  it("alternates an orange Sell-With bullet to purple Sell-In", () => {
    expect(quarterBulletMotion(toggleQuarterBulletMotion("Cymulate — update", rows), rows)).toBe("Sell-In");
  });
  it("starts an unclassified bullet with purple Sell-In", () => {
    expect(quarterBulletMotion(toggleQuarterBulletMotion("Unknown — update", rows), rows)).toBe("Sell-In");
  });
  it("keeps a manual choice through save sanitization and applies it before automatic evidence and filtering", () => {
    const [saved] = sanitizeQuarterBullets([toggleQuarterBulletMotion("Skan — Sell-In expansion", rows)], 12);
    if (!saved) throw new Error("Expected the saved bullet");
    expect(saved).toBe("[Sell-With] Skan — Sell-In expansion");
    expect(quarterBulletMotion(saved, rows)).toBe("Sell-With");
    expect(matchesQuarterMotion(quarterBulletMotion(saved, rows), "Sell-With")).toBe(true);
    expect(matchesQuarterMotion(quarterBulletMotion(saved, rows), "Sell-In")).toBe(false);
  });
  it("preserves the manual motion when its bullet text is edited", () => {
    const edited = editQuarterBulletText("[Sell-With] G2RL — expansion", "G2RL — renewal");
    expect(edited).toBe("[Sell-With] G2RL — renewal");
    expect(quarterBulletMotion(edited, rows)).toBe("Sell-With");
    expect(editQuarterBulletText("Original", "Updated")).toBe("Updated");
  });
  it("shows only Sell-In bullets and financial groups when Sell-In is selected", () => {
    expect(rows.filter((r) => matchesQuarterMotion(r.motion, "Sell-In")).map((r) => r.name)).toEqual(["Process mining", "Deployment"]);
    expect(matchesQuarterMotion(quarterBulletMotion("Cymulate — managed security update", rows), "Sell-In")).toBe(false);
  });
  it("shows only Sell-With bullets and financial groups when Sell-With is selected", () => {
    expect(rows.filter((r) => matchesQuarterMotion(r.motion, "Sell-With")).map((r) => r.name)).toEqual(["Joint solution", "Managed security"]);
    expect(matchesQuarterMotion(quarterBulletMotion("G2RL — expansion", rows), "Sell-With")).toBe(false);
  });
  it("restores both motions and neutral bullets when Both is selected", () => {
    expect(rows.filter((r) => matchesQuarterMotion(r.motion, "Both"))).toEqual(rows);
    expect(matchesQuarterMotion(null, "Both")).toBe(true);
    expect(matchesQuarterMotion(null, "Sell-In")).toBe(false);
    expect(matchesQuarterMotion(null, "Sell-With")).toBe(false);
  });
  it("classifies Sell-In and Sell-To as Sell-In for purple markers", () => {
    expect(quarterBulletMotion("Skan — Sell-In expansion", rows)).toBe("Sell-In");
    expect(quarterBulletMotion("Skan — Sell-To growth", rows)).toBe("Sell-In");
  });
  it("classifies Sell-With as Sell-With for orange markers", () => {
    expect(quarterBulletMotion("Skan — Sell-With launch", rows)).toBe("Sell-With");
  });
  it("uses the real company motion when it is unique", () => {
    expect(quarterBulletMotion("G2RL - proceeding to production", rows)).toBe("Sell-In");
    expect(quarterBulletMotion("Cymulate - managed security lost momentum", rows)).toBe("Sell-With");
  });
  it("resolves a company with both motions using the mentioned workstream or Dell BU", () => {
    expect(quarterBulletMotion("Skan — moving from Process mining to a Large Action Model", rows)).toBe("Sell-In");
    expect(quarterBulletMotion("Skan — joint solution with ISG", rows)).toBe("Sell-With");
    expect(quarterBulletMotion("Skan — Dell IT renewal", rows)).toBe("Sell-In");
  });
  it("does not guess unknown, mixed or ambiguous motions or partial company names", () => {
    expect(quarterBulletMotion("Skan — growth", rows)).toBeNull();
    expect(quarterBulletMotion("G2RL and Cymulate — updates", rows)).toBeNull();
    expect(quarterBulletMotion("Unknown — growth", rows)).toBeNull();
    expect(quarterBulletMotion("Skanster — expansion", rows)).toBeNull();
  });
});