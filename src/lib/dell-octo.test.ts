import { describe, expect, it } from "vitest";
import { OCTO_FIELD, OCTO_OPTIONS, octoStatuses } from "./dell-octo";
import { PROFILE_FIELD_DEFS, storedValueFor } from "./portco-fields-schema";

describe("Dell OCTO company status", () => {
  it("allows the four requested dropdown options", () => {
    const def = PROFILE_FIELD_DEFS.find((d) => d.name === OCTO_FIELD);
    if (!def) throw new Error("OCTO field missing");
    expect(def.options).toEqual(["Evaluating", "Proof of life", "Internal use - AI-4", "ISV ecosystem"]);
    for (const option of OCTO_OPTIONS) expect(storedValueFor(def, [option])).toBe(option);
    expect(() => storedValueFor(def, ["Other"])).toThrow();
  });
  it("keeps both AI-4 and ISV ecosystem for Maven AGI and Sycamore", () => {
    const def = PROFILE_FIELD_DEFS.find((d) => d.name === OCTO_FIELD);
    if (!def) throw new Error("OCTO field missing");
    expect(octoStatuses(storedValueFor(def, ["Internal use - AI-4", "ISV ecosystem"])))
      .toEqual(["Internal use - AI-4", "ISV ecosystem"]);
  });
  it("leaves unset companies without an OCTO pill", () => {
    expect(octoStatuses("")).toEqual([]);
  });
});