import { describe, expect, it } from "vitest";
import { quarterBulletMotion } from "./quarter-bullet-motion";

const rows = [
  { company: "Skan", motion: "Sell-In" as const, name: "Process mining", bu: "Dell - IT" },
  { company: "Skan", motion: "Sell-With" as const, name: "Joint solution", bu: "Dell - ISG" },
  { company: "G2RL", motion: "Sell-In" as const, name: "Deployment", bu: "Dell - IT" },
  { company: "Cymulate", motion: "Sell-With" as const, name: "Managed security", bu: "Dell - ISG" },
];

describe("quarterly bullet motion", () => {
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