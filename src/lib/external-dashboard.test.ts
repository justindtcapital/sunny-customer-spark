import { describe, expect, it } from "vitest";
import { EXTERNAL_BRAND, EXTERNAL_LABELS, buildOctoView, callerCandidates, canOpenDashboard, externalStageBoard, filterExternalCompanies, isViewerEmail, selectableCompanies, validateViewerEdit, TOKEN_PATTERN } from "./external-dashboard";
import { OCTO_FIELD, OCTO_NOTES_FIELD } from "./dell-octo";
import type { DellRow } from "./dell-leverage";

const row = (over: Partial<DellRow>): DellRow => ({
  id: "w1:Sell-In", workstreamId: "w1", company: "Acme", domain: "AI", name: "Acme x ISG", motion: "Sell-In", statuses: ["Engaged / Progressing"],
  stage: "Engaged / Progressing" as DellRow["stage"], outcomes: [], bu: "Dell - ISG",
  stakeholders: [{ name: "Pat Lee", status: "linked", title: "VP Engineering", urid: "c-123" }], products: ["Dell OEM"],
  engagementNotes: "Pilot is running in two sites.\n- This is a top priority for the fund.", asks: ["Intro to the CTO"], dtcStatus: "Working to Complete",
  octoStatuses: [], completed: false, noSuccess: false, updatedAt: "2026-12-01", ...over,
});

describe("external dashboard access", () => {
  it("lets only named dell.com viewers in, and only while the dashboard is on", () => {
    const viewers = ["dan.mitchell@dell.com"];
    expect(canOpenDashboard({ email: "Dan.Mitchell@dell.com", isTeam: false, active: true, viewers })).toBe(true);
    expect(canOpenDashboard({ email: "someone.else@dell.com", isTeam: false, active: true, viewers })).toBe(false);
    expect(canOpenDashboard({ email: "dan.mitchell@dell.com", isTeam: false, active: false, viewers })).toBe(false);
    expect(canOpenDashboard({ email: "dan.mitchell@gmail.com", isTeam: false, active: true, viewers: ["dan.mitchell@gmail.com"] })).toBe(false);
  });

  it("always lets the team in to preview and manage", () => {
    expect(canOpenDashboard({ email: "chrisf@dt-capital.net", isTeam: true, active: false, viewers: [] })).toBe(true);
  });

  it("never treats a typed address as the team, even a teammate's", () => {
    const typed = callerCandidates(null, " Julia.Beech@Dell.com ");
    expect(typed).toEqual([{ email: "julia.beech@dell.com", teamEmail: null }]);
    expect(canOpenDashboard({ email: typed[0]!.email, isTeam: !!typed[0]!.teamEmail, active: true, viewers: ["dan.mitchell@dell.com"] })).toBe(false);
    const session = { email: "julia.beech@dell.com", teamEmail: "julia.beech@dell.com" };
    expect(callerCandidates(session, "dan.mitchell@dell.com")[0]).toBe(session);
    expect(callerCandidates(null, "")).toEqual([]);
  });

  it("accepts exact dell.com addresses only", () => {
    expect(isViewerEmail("dan.mitchell@dell.com")).toBe(true);
    for (const bad of ["dan@notdell.com", "dan@dell.com.evil.io", "dan@sub.dell.com", "dan@dell.co", "dell.com"]) expect(isViewerEmail(bad)).toBe(false);
  });

  it("uses long unguessable link codes", () => {
    expect(TOKEN_PATTERN.test("k7Qm2xVb9RtLz4HsWp3Ny8")).toBe(true);
    expect(TOKEN_PATTERN.test("octo-dan")).toBe(false);
  });
});

describe("what an external viewer receives", () => {
  const rows = [
    row({}),
    row({ id: "w1:Sell-With", motion: "Sell-With", statuses: ["Interested"], stage: "Interested" }),
    row({ id: "w2:Sell-In", workstreamId: "w2", company: "Hidden Co", name: "Hidden x CSG" }),
    row({ id: "w3:Sell-In", workstreamId: "w3", name: "Old work", completed: true }),
    row({ id: "w4:Sell-In", workstreamId: "w4", name: "Lost work", noSuccess: true }),
  ];
  const view = buildOctoView(rows, { companies: ["acme"], showNotes: true, octoOf: () => ({ status: "Active (GTM)", notes: "Reviewed in Q4" }) });

  it("shows only the selected companies and their open workstreams", () => {
    expect(view.map((c) => c.company)).toEqual(["Acme"]);
    expect(view[0]!.workstreams.map((w) => w.name)).toEqual(["Acme x ISG"]);
    expect(view[0]!.workstreams[0]!.motions).toEqual([{ motion: "Sell-In", statuses: ["Engaged / Progressing"], stage: "Engaged / Progressing" }, { motion: "Sell-With", statuses: ["Interested"], stage: "Interested" }]);
  });

  it("never carries DTC status, asks, priorities, owners or contact ids", () => {
    const text = JSON.stringify(view);
    for (const secret of ["Working to Complete", "dtcStatus", "Intro to the CTO", "asks", "c-123", "urid", "Hidden Co", "top priority", "products", "Dell OEM"]) expect(text).not.toContain(secret);
    expect(Object.keys(view[0]!.workstreams[0]!).sort()).toEqual(["id", "motions", "name", "notes", "stakeholders"]);
    expect(view[0]!.workstreams[0]!.stakeholders).toEqual([{ name: "Pat Lee", title: "VP Engineering" }]);
  });

  it("includes Dell-facing notes only when the dashboard shows them", () => {
    expect(view[0]!.workstreams[0]!.notes).toEqual(["Pilot is running in two sites."]);
    expect(buildOctoView(rows, { companies: ["acme"], showNotes: false })[0]!.workstreams[0]!.notes).toEqual([]);
  });

  it("offers the team only companies with open workstreams to add", () => {
    expect(selectableCompanies(rows)).toEqual(["Acme", "Hidden Co"]);
  });
});

describe("what an external viewer can change", () => {
  const base = { company: "Acme", editableFields: [OCTO_FIELD, OCTO_NOTES_FIELD], companies: ["acme"] };

  it("accepts an OCTO status choice, clearing it, and OCTO notes", () => {
    expect(validateViewerEdit({ ...base, field: OCTO_FIELD, value: "Active (GTM)" })).toEqual({ ok: true, value: "Active (GTM)" });
    expect(validateViewerEdit({ ...base, field: OCTO_FIELD, value: "" })).toEqual({ ok: true, value: "" });
    expect(validateViewerEdit({ ...base, field: OCTO_NOTES_FIELD, value: "  Met the team\ntwice " })).toEqual({ ok: true, value: "Met the team twice" });
  });

  it("refuses any other field, even one the dashboard lists by mistake", () => {
    expect(validateViewerEdit({ ...base, field: "DTC Priority", value: "1 - Needle Mover" }).ok).toBe(false);
    expect(validateViewerEdit({ ...base, editableFields: [OCTO_FIELD, "DTC Priority"], field: "DTC Priority", value: "x" }).ok).toBe(false);
    expect(validateViewerEdit({ ...base, editableFields: [], field: OCTO_FIELD, value: "Active (GTM)" }).ok).toBe(false);
  });

  it("refuses companies that are not on the dashboard, unknown statuses and oversized notes", () => {
    expect(validateViewerEdit({ ...base, company: "Hidden Co", field: OCTO_FIELD, value: "Active (GTM)" }).ok).toBe(false);
    expect(validateViewerEdit({ ...base, field: OCTO_FIELD, value: "Evaluating" }).ok).toBe(false);
    expect(validateViewerEdit({ ...base, field: OCTO_NOTES_FIELD, value: "x".repeat(1501) }).ok).toBe(false);
  });
});

describe("external status board", () => {
  const view = buildOctoView([
    row({}),
    row({ id: "w1:Sell-With", motion: "Sell-With", statuses: ["Interested"], stage: "Interested" }),
    row({ id: "w5:Sell-In", workstreamId: "w5", name: "Acme x CSG", statuses: ["Interested"], stage: "Interested" }),
    row({ id: "w6:Sell-With", workstreamId: "w6", company: "Beta", name: "Beta x ISG", motion: "Sell-With", statuses: ["Interested"], stage: "Interested" }),
  ], { companies: ["acme", "beta"], showNotes: false });

  it("puts each company under every status it has work in, with its motions and workstream count", () => {
    const board = externalStageBoard(view);
    expect(board.map((c) => c.stage)).toEqual(["Interested", "Working to Engage", "Engaged / Stalled", "Engaged / Progressing", "Existing"]);
    expect(board[0]).toEqual({ stage: "Interested", workstreams: 3, companies: [
      { company: "Acme", motions: ["Sell-In", "Sell-With"], workstreams: 2 },
      { company: "Beta", motions: ["Sell-With"], workstreams: 1 },
    ] });
    expect(board[3]!.companies).toEqual([{ company: "Acme", motions: ["Sell-In"], workstreams: 1 }]);
    expect(board[1]!.companies).toEqual([]);
  });

  it("narrows the list to a clicked status or company", () => {
    const progressing = filterExternalCompanies(view, { stage: "Engaged / Progressing", company: null });
    expect(progressing.map((c) => [c.company, c.workstreams.map((w) => w.name)])).toEqual([["Acme", ["Acme x ISG"]]]);
    expect(filterExternalCompanies(view, { stage: null, company: "Beta" }).map((c) => c.company)).toEqual(["Beta"]);
    expect(filterExternalCompanies(view, { stage: null, company: null })).toHaveLength(2);
  });
});

describe("external page wording", () => {
  it("is branded DTC Venture Pulse and never says Dell", () => {
    expect(EXTERNAL_BRAND).toBe("DTC Venture Pulse");
    for (const text of [EXTERNAL_BRAND, ...Object.values(EXTERNAL_LABELS)]) expect(text).not.toMatch(/dell/i);
  });
});
