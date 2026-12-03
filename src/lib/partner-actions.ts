import type { HomeReminder } from "./home-momentum";
import type { Partner } from "./partners";
import { detectPartners, matchPartner } from "./partners";
import { personInText } from "./network-notes";
import type { ActionContext } from "@/components/actions/ActionComposer";
import type { Workstream } from "./workstream-parse";

export interface PartnerActionLink {
  recordId: string;
  direct: boolean;
  steps: { action: string; partner: string }[];
}

export function partnerWorkstreams(workstreams: Workstream[], partner: Partner, contacts: { name: string; email: string }[]): Workstream[] {
  return workstreams.filter((w) => detectPartners([w.name, w.dellTargets, w.dellStakeholders, w.nextSteps, w.channel, w.category].join(" "), [partner]).length > 0
    || contacts.some((p) => personInText(p, w.dellStakeholders)));
}

/** Undated/informational review steps are actionable sources, not newly created reminders. */
export function partnerNextSteps(input: {
  partner: Partner; contacts: { name: string; email: string }[];
  records: { recordId: string; title: string; summary: string; portco: string }[];
  reviews: Map<string, { status?: string; partners?: string[]; contacts?: string[]; nextSteps?: { action: string; partner?: string; portco?: string; who: string; whoEmail?: string; dueDate: string }[] }>;
  activities: { activityId: string; recordId: string; title: string; type: string; resolved?: boolean }[];
}): ActionContext[] {
  const out: ActionContext[] = [];
  const emails = new Set(input.contacts.map((c) => c.email.toLowerCase()).filter(Boolean));
  for (const record of input.records) {
    const review = input.reviews.get(record.recordId);
    if (!review || review.status === "skipped") continue;
    const direct = !!review.partners?.some((p) => matchPartner(p, [input.partner])) || !!review.contacts?.some((e) => emails.has(e.toLowerCase()));
    for (const [index, step] of (review.nextSteps || []).entries()) {
      if (!step.action.trim() || (step.partner ? !matchPartner(step.partner, [input.partner]) : !direct)) continue;
      // Tracked next steps (including completed ones) belong to the existing reminder store.
      if (input.activities.some((a) => a.recordId === record.recordId && a.type === "follow-up" && a.title.trim().toLowerCase() === step.action.trim().toLowerCase())) continue;
      const sourceId = `partner-step:${record.recordId}:${index}`;
      if (input.activities.some((a) => a.recordId === sourceId && a.activityId.startsWith("action:") && a.type !== "action-undone")) continue;
      out.push({ sourceKind: "note", sourceId, recordId: record.recordId, title: step.action,
        text: [`Partner: ${input.partner.name}`, record.title, record.summary, step.dueDate && `Due: ${step.dueDate}`, step.who && `Assigned to: ${step.who}`].filter(Boolean).join("\n"),
        people: [], portcos: (step.portco || record.portco).split(/\s*[,;]\s*/).filter(Boolean), focusCompany: input.partner.name,
      });
    }
  }
  return out;
}

/** Read-only membership: explicit per-step tags take precedence over source-level tags. */
export function partnerActions(reminders: HomeReminder[], partner: Partner, contacts: { name: string; email: string }[], workstreams: Workstream[], links: PartnerActionLink[]): HomeReminder[] {
  const records = new Map(links.map((r) => [r.recordId, r]));
  const byId = new Map(reminders.map((r) => [r.activityId || r.id, r]));
  const gids = new Set(workstreams.map((w) => w.gid));
  const emails = new Set(contacts.map((p) => p.email.trim().toLowerCase()).filter(Boolean));
  const key = (s: string) => s.trim().toLowerCase();
  const linked = (r: HomeReminder, seen = new Set<string>()): boolean => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    const record = r.recordId ? records.get(r.recordId) : undefined;
    const step = record?.steps.find((s) => key(s.action) === key(r.summary));
    if (step?.partner) return matchPartner(step.partner, [partner]) !== null;
    const gid = r.workstreamGid || (r.recordId?.startsWith("ws:") ? r.recordId.slice(3) : "");
    if (gids.has(gid) || record?.direct) return true;
    if (r.email && emails.has(key(r.email))) return true;
    if (r.people?.some((p) => p.email && emails.has(key(p.email)))) return true;
    if ([r.groupCompany, r.company].some((c) => c && matchPartner(c, [partner]))) return true;
    const prior = r.recordId ? byId.get(r.recordId) : undefined;
    return prior ? linked(prior, seen) : false;
  };
  return [...new Map(reminders.filter((r) => linked(r)).map((r) => [r.activityId || r.id, r])).values()]
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.summary.localeCompare(b.summary));
}

export function partnerWorkstreamContext(w: Workstream, partnerName: string): ActionContext {
  return {
    sourceKind: "workstream", sourceId: `ws:${w.gid}`, workstreamGid: w.gid,
    title: `${w.company} – ${w.name}`,
    text: [`Partner: ${partnerName}`, w.notes, w.traction, w.nextSteps && `Next steps: ${w.nextSteps}`, w.dellStakeholders && `Stakeholders: ${w.dellStakeholders}`].filter(Boolean).join("\n"),
    people: [], portcos: w.company ? [w.company] : [], focusCompany: partnerName,
    stakeholders: w.dellStakeholders,
    tracks: w.segment === "BD" || w.segment === "GTM" ? [w.segment] : [],
  };
}

export function partnerFollowUpContext(r: HomeReminder, partnerName: string, workstreams: Workstream[]): ActionContext {
  const gid = r.workstreamGid || (r.recordId?.startsWith("ws:") ? r.recordId.slice(3) : "");
  const parent = workstreams.find((w) => w.gid === gid);
  return {
    sourceKind: "followup", sourceId: r.activityId || r.id,
    ...(r.activityId ? { followUpActivityId: r.activityId } : {}),
    ...(r.recordId ? { recordId: r.recordId } : {}), ...(gid ? { workstreamGid: gid } : {}),
    title: r.summary || `Follow up with ${r.person}`,
    text: [`Partner: ${partnerName}`, r.details || r.originalNote || r.summary, r.origin?.title, r.origin?.text, parent?.notes].filter(Boolean).join("\n"),
    people: r.people || (r.email ? [{ name: r.contactName || r.person, email: r.email }] : []),
    portcos: r.company ? r.company.split(/\s*[,;]\s*/).filter(Boolean) : [],
    ...(r.tracks ? { tracks: r.tracks } : {}), focusCompany: partnerName,
    ...(parent?.dellStakeholders ? { stakeholders: parent.dellStakeholders } : {}),
  };
}