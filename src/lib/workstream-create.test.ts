import { describe, it, expect } from "vitest";
import { createWorkstreamFieldDefs, removeWorkstreamFromList, upsertWorkstreamList, validateWorkstreamCreateDraft } from "./workstream-create";
import type { Workstream } from "./workstream-parse";
import { swdSync } from "./sell-with-dell-status";
import { sellInSync } from "./sell-in-status";

describe("createWorkstreamFieldDefs", () => {
  it("returns status, priority, and BD program fields without Dell Stakeholders", () => {
    const names = createWorkstreamFieldDefs("BD").map((f) => f.fieldName);
    expect(names).toEqual([
      "Workstream Status",
      "Workstream Priority",
      "Dell Targets",
      "Sell-In Status",
      "Sell With Dell Status",
    ]);
  });

  it("returns status, priority, and GTM program fields", () => {
    const names = createWorkstreamFieldDefs("GTM").map((f) => f.fieldName);
    expect(names).toEqual([
      "Workstream Status",
      "Workstream Priority",
      "SageTap Status",
      "Sell With Dell Status",
      "GTM Strategy Category",
    ]);
  });
});

describe("validateWorkstreamCreateDraft", () => {
  it("requires a non-empty workstream name", () => {
    expect(validateWorkstreamCreateDraft({ segment: "GTM", name: "   " })).toEqual({
      ok: false,
      field: "name",
      error: "Workstream name is required.",
    });
  });

  it("rejects names longer than 200 characters", () => {
    const res = validateWorkstreamCreateDraft({ segment: "BD", name: "a".repeat(201) });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.field).toBe("name");
  });

  it("normalizes teammate owner aliases and validates workstream fields", () => {
    const res = validateWorkstreamCreateDraft({
      segment: "BD",
      name: "  Dell Services alignment  ",
      owner: "julia",
      notes: "  Kickoff call scheduled.  ",
      fields: {
        "Workstream Status": ["Early Conversations"],
        "Workstream Priority": "1: High - Must Do",
        "Dell Targets": "Dell - Services",
        "Sell-In Status": "1 - Interested",
        "Sell With Dell Status": ["1 - Interested", "2 - Working to Engage"],
        "Dell Stakeholders": "Jane Doe, John Smith",
      },
    });
    expect(res).toEqual({
      ok: true,
      name: "Dell Services alignment",
      owner: "Julia Beech",
      notes: "Kickoff call scheduled.",
      fields: {
        "Workstream Status": "Early Conversations",
        "Workstream Priority": "1: High - Must Do",
        "Dell Targets": "Dell - Services",
        "Sell-In Status": "1 - Interested",
        "Sell With Dell Status": "1 - Interested, 2 - Working to Engage",
        "Dell Stakeholders": "Jane Doe, John Smith",
      },
    });
  });

  it("rejects invalid owners and invalid choice values", () => {
    const badOwner = validateWorkstreamCreateDraft({ segment: "GTM", name: "Pitch update", owner: "Someone Else" });
    expect(badOwner.ok).toBe(false);
    if (!badOwner.ok) expect(badOwner.field).toBe("owner");

    const badStatus = validateWorkstreamCreateDraft({
      segment: "GTM",
      name: "Pitch update",
      fields: { "Workstream Status": ["Not a real status"] },
    });
    expect(badStatus.ok).toBe(false);
    if (!badStatus.ok) expect(badStatus.field).toBe("Workstream Status");
  });
});

describe("upsertWorkstreamList", () => {
  const ws = (gid: string, name: string): Workstream => ({
    gid,
    companyKey: "savant",
    company: "Savant",
    segment: "GTM",
    name,
    rawName: name,
    status: "",
    workstreamStatus: "",
    workstreamPriority: "",
    category: "",
    sellInStatus: "",
    maturity: "",
    dellTargets: "",
    dellStakeholders: "",
    nextSteps: "",
    traction: "",
    momentum: "",
    channel: "",
    targets: "",
    sageTapStatus: "",
    lastPitchReviewed: "",
    gtmMaturity: "",
    salesMaturity: "",
    notes: "",
    fields: {},
    owner: "Chris Falloon",
    completed: false,
    lastActivity: "2026-12-02",
  });

  it("appends a new workstream and replaces an existing one by gid without mutating", () => {
    const a = ws("ws-1", "First");
    const b = ws("ws-2", "Second");
    const list = [a];
    const appended = upsertWorkstreamList(list, b);
    expect(appended.map((w) => w.gid)).toEqual(["ws-1", "ws-2"]);
    expect(list).toHaveLength(1);

    const updated = upsertWorkstreamList(appended, ws("ws-2", "Second updated"));
    expect(updated.map((w) => w.name)).toEqual(["First", "Second updated"]);
  });

  it("removes a deleted workstream by gid without mutating the original list", () => {
    const list = [ws("ws-1", "First"), ws("ws-2", "Second")];
    const next = removeWorkstreamFromList(list, "ws-1");
    expect(next.map((w) => w.gid)).toEqual(["ws-2"]);
    expect(list).toHaveLength(2);
    expect(removeWorkstreamFromList(null, "ws-1")).toEqual([]);
  });

  it("re-syncs company Dell statuses when a workstream is deleted while keeping sibling statuses", () => {
    // Last workstream holding a Dell status removes it from the company.
    expect(
      sellInSync.companyStatusAfterWorkstreamEdit({
        company: "2 - Working to Engage",
        before: "2 - Working to Engage",
        after: "",
        otherWorkstreams: [],
      }),
    ).toBe("");

    // Sibling workstream holding the same status preserves it on the company.
    expect(
      swdSync.companyStatusAfterWorkstreamEdit({
        company: "1 - Interested, 3 - Engaged / Progressing",
        before: "1 - Interested",
        after: "",
        otherWorkstreams: ["1 - Interested"],
      }),
    ).toBe("1 - Interested, 3 - Engaged / Progressing");
  });
});