import { describe, expect, it } from "vitest";
import { normalizeOperationsFiling } from "../src/lib/notes-filing";

describe("operations filing migration", () => {
  it("maps legacy operations destinations to PortDev Ops", () => {
    for (const value of ["PortCo Operations", "PortCo Ops", "PortCoOps", "Port Operations", "PortDevOps", "PortDev Operations", "PortDev Ops"]) {
      expect(normalizeOperationsFiling(value)).toBe("PortDev Ops");
    }
  });
  it("preserves company and other filing destinations", () => {
    for (const value of ["Meeting Notes/PortCo Operations", "Network Updates", "Investor Updates/Example", ""]) {
      expect(normalizeOperationsFiling(value)).toBe(value);
    }
  });
});