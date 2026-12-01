import { describe, expect, it } from "vitest";
import { planCleanup } from "./portco-classification-cleanup-plan";

function fixture(name = "Augment") {
  return {
    tabs: {
      "Portfolio Companies": [["Company Name", "URID", "Focus Area(s)", "Website", "Summary", "HQ"], [name, "", "Autonomous AI assistants", "", "Approved wording", ""]],
      "PortCo Profiles": [["Company", "PortCo URID", "DTC Priority"], [name, "", "Exited"]],
      Workstreams: [["Company", "PortCo URID", "Workstream ID"], [name, "", "ws-keep"]],
    },
    approved: [["Company Name", "URID", "Focus Area(s)", "Website", "Summary", "HQ"], [name, "", "Autonomous AI assistants", "", "Approved wording", ""]],
  };
}
describe("approved PortCo cleanup", () => {
  it("assigns one stable identity across all four views", () => {
    const f = fixture(), plan = planCleanup(f.tabs, f.approved, () => "unique-id");
    expect(plan.edits.filter(e => /URID/.test(e.field))).toHaveLength(4);
    expect(plan.edits.filter(e => /URID/.test(e.field)).every(e => e.after === "unique-id")).toBe(true);
    expect(plan.edits.some(e => /Priority|Workstream ID|Summary/.test(e.field))).toBe(false);
  });
  it("classifies Augment as Supply Chain on both company sheets", () => {
    const f = fixture(), plan = planCleanup(f.tabs, f.approved, () => "unique-id");
    expect(plan.edits.filter(e => e.field === "Focus Area(s)").map(e => e.after)).toEqual(["Supply Chain", "Supply Chain"]);
  });
  it("preserves a recovered ID and rejects conflicting IDs", () => {
    const f = fixture();
    const p = f.tabs["PortCo Profiles"][1];
    if (!p) throw new Error("Fixture missing");
    p[1] = "existing-id";
    expect(planCleanup(f.tabs, f.approved, () => "wrong-id").identities[0]?.id).toBe("existing-id");
    const a = f.approved[1];
    if (!a) throw new Error("Fixture missing");
    a[1] = "conflict-id";
    expect(() => planCleanup(f.tabs, f.approved, () => "wrong-id")).toThrow("Conflicting IDs");
  });
  it("uses Chris's approved Cloud category for HF0", () => {
    const f = fixture("HF0");
    expect(planCleanup(f.tabs, f.approved, () => "unique-id").edits.filter(e => e.field === "Focus Area(s)").map(e => e.after)).toEqual(["Cloud", "Cloud"]);
  });
  it("cannot edit an ambiguous exact-name identity", () => {
    const f = fixture();
    f.approved.push(["Augment", "", "", "", "", ""]);
    expect(() => planCleanup(f.tabs, f.approved, () => "unique-id")).toThrow("No unique linked record");
  });
  it("repairs Treeverse from the approved lakeFS description, not generated text", () => {
    const f = fixture("Treeverse"), row = f.approved[1];
    if (!row) throw new Error("Fixture missing");
    row[3] = "https://lakefs.io/";
    row[4] = "Creator of lakeFS, Git-like version control for data lakes.";
    const edits = planCleanup(f.tabs, f.approved, () => "unique-id").edits;
    expect(edits.find(e => e.tab === "Portfolio Companies" && e.field === "Website")?.after).toBe("https://lakefs.io/");
    expect(edits.find(e => e.tab === "Portfolio Companies" && e.field === "Summary")?.after).toBe(row[4]);
  });
  it("sets Enlightra to Silicon with the verified optical interconnect website", () => {
    const f = fixture("Enlightra"), edits = planCleanup(f.tabs, f.approved, () => "unique-id").edits;
    expect(edits.filter(e => e.field === "Focus Area(s)").map(e => e.after)).toEqual(["Silicon", "Silicon"]);
    expect(edits.filter(e => e.field === "Website").map(e => e.after)).toEqual(["https://enlightra.com", "https://enlightra.com"]);
  });
  it("replaces UnilinQ's obsolete stealth description on both sheets", () => {
    const f = fixture("UnilinQ"), edits = planCleanup(f.tabs, f.approved, () => "unique-id").edits;
    expect(edits.filter(e => e.field === "Summary").map(e => e.after)).toEqual(Array(2).fill("UnilinQ builds the Enterprise Context Layer for AI agents, a semantic middleware platform that extracts, contextualizes, and links enterprise data across systems of record."));
  });
});