import { describe, expect, it } from "vitest";
import { relationshipOwnerLabel } from "./campaigns";

describe("relationshipOwnerLabel", () => {
  it("shows an existing person's owner by full name", () => {
    expect(relationshipOwnerLabel({ origin: "network", owner: "Chris Falloon" })).toBe("Chris Falloon");
    expect(relationshipOwnerLabel({ origin: "prospect", owner: "julia.beech@dell.com" })).toBe("Julia Beech");
  });
  it("shows Unassigned when an existing person has no owner", () => {
    expect(relationshipOwnerLabel({ origin: "network", owner: "" })).toBe("Unassigned");
    expect(relationshipOwnerLabel({ origin: "prospect" })).toBe("Unassigned");
  });
  it("shows a dash for people not in Venture Pulse yet", () => {
    expect(relationshipOwnerLabel({ origin: "apollo" })).toBe("—");
    expect(relationshipOwnerLabel({ origin: "upload" })).toBe("—");
  });
});
