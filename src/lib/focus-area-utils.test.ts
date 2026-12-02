import { describe, expect, it } from "vitest";
import { canonicalFocusAreas, focusAreaMatches, normalizeFocusArea } from "./focus-area-utils";

describe("focus-area-utils primary domain alignment", () => {
  it("keeps Supply Chain as Supply Chain rather than matching AI inside chain", () => {
    expect(normalizeFocusArea("Supply Chain")).toBe("Supply Chain");
    expect(normalizeFocusArea("supply chain")).toBe("Supply Chain");
    expect(normalizeFocusArea("SupplyChain")).toBe("Supply Chain");
  });

  it("folds Logistics into Supply Chain", () => {
    expect(normalizeFocusArea("Logistics")).toBe("Supply Chain");
    expect(normalizeFocusArea("logistics")).toBe("Supply Chain");
    expect(canonicalFocusAreas(["Logistics", "Supply Chain", "AI"])).toEqual(["AI", "Supply Chain"]);
    expect(focusAreaMatches("Logistics", ["Supply Chain"])).toBe(true);
  });
});