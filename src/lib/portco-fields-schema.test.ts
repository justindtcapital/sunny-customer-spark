import { describe, it, expect } from "vitest";
import { PROFILE_FIELD_DEFS, WORKSTREAM_FIELD_DEFS, fieldMeta, planRowEdit, storedOwner, storedValueFor } from "./portco-fields-schema";

const def = (name: string) => [...PROFILE_FIELD_DEFS, ...WORKSTREAM_FIELD_DEFS].find((d) => d.name === name)!;

describe("PortCo field edits", () => {
  it("Lead Investor accepts only the fixed investor list", () => {
    const lead = def("Lead Investor");
    expect(lead.options).toEqual([
      "Barrel",
      "Bevan",
      "Chris",
      "Daniel",
      "Deepak",
      "Elana",
      "Gregg",
      "Nina",
      "Radhika",
      "Raman",
      "Scott",
      "Yair",
    ]);
    expect(storedValueFor(lead, "Nina")).toBe("Nina");
    expect(storedValueFor(lead, "Bevan")).toBe("Bevan");
    expect(storedValueFor(def("Lead Investor"), "Scott")).toBe("Scott");
    expect(() => storedValueFor(lead, "Omri")).toThrow();
    expect(() => storedValueFor(def("Lead Investor"), "Bob")).toThrow();
  });
  it("preserves an existing legacy Lead Investor record when other fields are edited", () => {
    const lead = def("Lead Investor");
    const meta = fieldMeta(lead, "Omri");
    expect(meta.value).toBe("Omri");
    expect(meta.options?.some((o) => o.name === "Omri")).toBe(true);
    const plan = planRowEdit(
      { "Lead Investor": "Omri", "Company Stage": "Seed" },
      [{ field: "Company Stage", original: "Seed", value: "Series A" }],
      PROFILE_FIELD_DEFS,
    );
    expect(plan).toEqual([{ field: "Company Stage", before: "Seed", after: "Series A" }]);
  });
  it("owners must be on the Venture Pulse team and are stored by full name", () => {
    expect(storedOwner("julia")).toBe("Julia Beech");
    expect(() => storedOwner("Random Person")).toThrow();
  });
  it("refuses an edit when someone changed the field since it was opened", () => {
    expect(() => planRowEdit({ "DTC Priority": "2 - Nurture" }, [{ field: "DTC Priority", original: "1 - Needle Mover", value: "3 - Back-Burner" }], PROFILE_FIELD_DEFS)).toThrow(/changed by someone else/);
  });
  it("writes only cells that actually change", () => {
    const plan = planRowEdit({ "Company Stage": "Seed", "DTC Priority": "2 - Nurture" }, [
      { field: "Company Stage", original: "Seed", value: "Series A" },
      { field: "DTC Priority", original: "2 - Nurture", value: "2 - Nurture" },
    ], PROFILE_FIELD_DEFS);
    expect(plan).toEqual([{ field: "Company Stage", before: "Seed", after: "Series A" }]);
  });
  it("Dell Leverage - Sell Through is not a workstream status", () => {
    expect(() => storedValueFor(def("Workstream Status"), ["Stalled", "Dell Leverage - Sell Through"])).toThrow();
  });
});

describe("multi-choice profile edits sent as one string", () => {
  it("splits a comma-separated Dell Channel Aligned value into its choices", () => {
    const d = PROFILE_FIELD_DEFS.find((x) => x.name === "Dell Channel Aligned")!;
    expect(storedValueFor(d, "Dell OEM, Dell CSS")).toBe("Dell OEM, Dell CSS");
    expect(() => storedValueFor(d, "Dell OEM, Dell Bogus")).toThrow();
  });
});
