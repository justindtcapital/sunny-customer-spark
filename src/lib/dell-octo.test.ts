import { describe, expect, it } from "vitest";
import { LEGACY_OCTO_OPTIONS, OCTO_FIELD, OCTO_NOTES_FIELD, OCTO_OPTIONS, isCurrentOcto, octoStatuses } from "./dell-octo";
import { PROFILE_FIELD_DEFS, storedValueFor } from "./portco-fields-schema";

describe("Dell OCTO company status", () => {
  it("offers the OCTO team's fourteen choices in their order", () => {
    expect([...OCTO_OPTIONS]).toEqual([
      "New (logged)", "New (tracking)", "Exploratory (questionnaire)", "Exploratory (defining fit)", "Exploratory (investment)",
      "Exploratory (negotiation)", "Active (recommended)", "Active (solution)", "Active (GTM)", "Active (DTC)", "Active (AI for)",
      "Active (other)", "Passed (no fit)", "Passed (check back)",
    ]);
  });

  it("takes exactly one current choice and refuses the retired ones", () => {
    const def = PROFILE_FIELD_DEFS.find((d) => d.name === OCTO_FIELD);
    if (!def) throw new Error("OCTO field missing");
    expect(def.type).toBe("enum");
    for (const option of OCTO_OPTIONS) expect(storedValueFor(def, option)).toBe(option);
    expect(() => storedValueFor(def, ["Active (GTM)", "Active (DTC)"])).toThrow();
    for (const old of LEGACY_OCTO_OPTIONS) expect(() => storedValueFor(def, old)).toThrow();
  });

  it("keeps previously saved statuses readable until they are remapped", () => {
    expect(octoStatuses("Internal use - AI-4, ISV ecosystem")).toEqual(["Internal use - AI-4", "ISV ecosystem"]);
    expect(isCurrentOcto("Internal use - AI-4, ISV ecosystem")).toBe(false);
    expect(octoStatuses("Active (GTM)")).toEqual(["Active (GTM)"]);
    expect(isCurrentOcto("Active (GTM)")).toBe(true);
  });

  it("leaves unset companies without an OCTO pill", () => {
    expect(octoStatuses("")).toEqual([]);
    expect(isCurrentOcto("")).toBe(true);
  });

  it("has an OCTO notes text field on the profile", () => {
    expect(PROFILE_FIELD_DEFS.find((d) => d.name === OCTO_NOTES_FIELD)?.type).toBe("text");
  });
});
