import { describe, expect, it } from "vitest";
import { matchDescriptionList, planDescriptionSave, shownDescriptions } from "./portco-descriptions";
import { formatPortcoList } from "./portco-list";

describe("PortCo tagline and description", () => {
  it("uses the two stored fields and never mixes in the old summary", () => {
    expect(shownDescriptions("Agentic AI platform", "", "Old summary. More.")).toEqual({ tagline: "Agentic AI platform", description: "" });
    expect(shownDescriptions("", "", "Old summary. More.")).toEqual({ tagline: "Old summary.", description: "Old summary. More." });
    expect(shownDescriptions("", "", "")).toEqual({ tagline: "", description: "" });
  });

  it("puts the tagline in email bullets exactly as written, and only name and website when blank", () => {
    const list = [
      { name: "Akka", website: "https://akka.io", summary: "Enterprise agentic AI & distributed systems platform" },
      { name: "Blank Co", website: "https://blank.co", summary: "" },
    ];
    expect(formatPortcoList(list, ["Akka", "Blank Co"]).text).toBe(
      "• Akka (https://akka.io) – Enterprise agentic AI & distributed systems platform\n• Blank Co (https://blank.co)",
    );
  });

  it("refuses a save over someone else's newer edit", () => {
    const seen = { tagline: "A", description: "B" };
    expect(planDescriptionSave({ tagline: "A", description: "B" }, seen, { tagline: "A2", description: "B" })).toEqual({
      ok: true, changes: [{ field: "Short Tagline", before: "A", after: "A2" }],
    });
    expect(planDescriptionSave({ tagline: "Other", description: "B" }, seen, { tagline: "A2", description: "B" }).ok).toBe(false);
  });

  it("matches a pasted list by exact name only and reports the rest", () => {
    const r = matchDescriptionList(
      [{ name: "akka ", tagline: "t", description: "d" }, { name: "Akka Labs", tagline: "t", description: "d" }],
      ["Akka", "Alation"],
    );
    expect(r.matched.map((m) => m.company)).toEqual(["Akka"]);
    expect(r.unmatched).toEqual(["Akka Labs"]);
    expect(r.missing).toEqual(["Alation"]);
  });
});
