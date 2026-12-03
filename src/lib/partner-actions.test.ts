import { describe, expect, it } from "vitest";
import { partnerActions, partnerFollowUpContext, partnerWorkstreamContext, partnerWorkstreams, partnerNextSteps, type PartnerActionLink } from "./partner-actions";
import type { HomeReminder } from "./home-momentum";
import type { Workstream } from "./workstream-parse";
import type { Partner } from "./partners";

const partner: Partner = { name: "Trace3", category: "Resellers & Integrators", website: "https://trace3.com", aliases: [], notes: "" };
const contacts = [{ name: "Troy Cogburn", email: "troy@trace3.com" }];
const ws: Workstream = {
  gid: "w1", companyKey: "sycamore", company: "Sycamore", name: "Partner introduction", rawName: "Partner introduction", segment: "GTM",
  status: "", workstreamStatus: "Working to Complete", workstreamPriority: "", category: "", sellInStatus: "", maturity: "", dellTargets: "",
  dellStakeholders: "Troy Cogburn", nextSteps: "Arrange discussion", traction: "", momentum: "", channel: "", targets: "", sageTapStatus: "",
  lastPitchReviewed: "", gtmMaturity: "", salesMaturity: "", notes: "Sycamore introduction context", fields: {}, owner: "Chris Falloon", completed: false, lastActivity: "",
};
const reminder = (id: string, extra: Partial<HomeReminder> = {}): HomeReminder => ({ id, person: "Chris Falloon", company: "Sycamore", owner: "Chris Falloon", due: "2026-12-04", source: "Notes", summary: "Arrange introduction", ...extra });
const links: PartnerActionLink[] = [{ recordId: "note1", direct: false, steps: [{ action: "Arrange introduction", partner: "Trace3" }, { action: "Email WWT", partner: "WWT" }] }];

describe("partner actions", () => {
  it("includes partner-tagged next steps without assigning sibling actions to that partner", () => {
    const rows = [reminder("a", { recordId: "note1" }), reminder("b", { recordId: "note1", summary: "Email WWT" })];
    expect(partnerActions(rows, partner, contacts, [], links).map((r) => r.id)).toEqual(["a"]);
  });
  it("honors per-step partner tags over source, contact and workstream links", () => {
    expect(partnerActions([reminder("b", { recordId: "note1", summary: "Email WWT", email: contacts[0]?.email || "", workstreamGid: "w1" })], partner, contacts, [ws], [{ ...links[0], recordId: "note1", direct: true, steps: links[0]?.steps || [] }])).toEqual([]);
  });
  it("includes actions linked by partner contact, company, source tag or workstream", () => {
    const rows = [reminder("email", { email: "TROY@TRACE3.COM" }), reminder("company", { company: "Trace3" }), reminder("source", { recordId: "tagged" }), reminder("work", { workstreamGid: "w1" }), reminder("other")];
    expect(partnerActions(rows, partner, contacts, [ws], [{ recordId: "tagged", direct: true, steps: [] }]).map((r) => r.id).sort()).toEqual(["company", "email", "source", "work"]);
  });
  it("deduplicates stable tasks and never mutates their records", () => {
    const rows = [reminder("a", { company: "Trace3" }), reminder("a", { company: "Trace3" })];
    const before = JSON.stringify(rows);
    expect(partnerActions(rows, partner, contacts, [], []).map((r) => r.id)).toEqual(["a"]);
    expect(JSON.stringify(rows)).toBe(before);
  });
  it("includes workstreams naming a partner contact without naming the partner", () => {
    expect(partnerWorkstreams([ws, { ...ws, gid: "other", dellStakeholders: "Unknown Person" }], partner, contacts).map((w) => w.gid)).toEqual(["w1"]);
  });
  it("passes exact follow-up identity, source note and workstream to Action now", () => {
    const ctx = partnerFollowUpContext(reminder("a", { activityId: "activity-a", recordId: "note1", workstreamGid: "w1", email: "troy@trace3.com", person: "Troy Cogburn" }), partner.name, [ws]);
    expect(ctx).toMatchObject({ sourceKind: "followup", sourceId: "activity-a", followUpActivityId: "activity-a", recordId: "note1", workstreamGid: "w1", focusCompany: "Trace3", people: contacts, portcos: ["Sycamore"] });
  });
  it("opens the selected workstream without marking it completed", () => {
    expect(partnerWorkstreamContext(ws, partner.name)).toMatchObject({ sourceKind: "workstream", sourceId: "ws:w1", workstreamGid: "w1", portcos: ["Sycamore"], focusCompany: "Trace3" });
    expect(ws.completed).toBe(false);
  });
  it("includes informational partner next steps without creating reminders or duplicating tracked/completed steps", () => {
    const reviews = new Map([["note", { nextSteps: [
      { action: "Intro Sycamore", partner: "Trace3", who: "Troy", dueDate: "", portco: "Sycamore" },
      { action: "Already tracked", partner: "Trace3", who: "Chris Falloon", dueDate: "" },
      { action: "Other partner", partner: "WWT", who: "Chris Falloon", dueDate: "" },
    ] }]]);
    const activities = [{ activityId: "tracked", recordId: "note", title: "Already tracked", type: "follow-up", resolved: true }];
    const before = JSON.stringify([...reviews]);
    const steps = partnerNextSteps({ partner, contacts, records: [{ recordId: "note", title: "Meeting", summary: "Introduction discussion", portco: "" }], reviews, activities });
    expect(steps.map((s) => s.title)).toEqual(["Intro Sycamore"]);
    expect(steps[0]).toMatchObject({ sourceId: "partner-step:note:0", recordId: "note", portcos: ["Sycamore"], focusCompany: "Trace3", people: [] });
    expect(JSON.stringify([...reviews])).toBe(before);
  });
});