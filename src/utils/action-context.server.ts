/**
 * Server-side context hydration for Action with V.I.C.
 * Pulls together the people and notes already tied to an action: tagged people,
 * the linked KnowledgeRecord (meeting summary, participants, review-tagged contacts,
 * next steps), chained prior follow-ups, linked workstream (notes, Dell stakeholders,
 * recent activity trail), and PortCo/partner contacts (by company name and verified domain).
 * Read-only — never mutates CRM/Sheets data.
 */
import { CORE_TEAM } from "@/lib/user-ownership";
import { companyDomainMap } from "@/lib/company-domains";
import { portcoMatchKey } from "@/lib/action-grouping";
import { workstreamTrail } from "@/lib/workstream-trail";
import { meetingTitleDefaults } from "@/lib/review-tagging";
import { buildEventRegisterTimeline, formatEventContextText, parseEventRecordId } from "@/lib/event-actions";
import {
  contextPeople,
  resolveTaggedRecipients,
  type ActionPersonSeed,
  type ContextPerson,
} from "@/lib/action-context-people";
import type { DirectoryPerson } from "@/lib/action-people";
import type { HarvestedActivity, KnowledgeRecord } from "./knowledge.server";
import type { NoteReview } from "./notes-inbox.server";

export interface ActionContextRef {
  sourceKind?: string;
  sourceId?: string;
  recordId?: string;
  workstreamGid?: string;
  eventUrid?: string;
  company?: string;
  portcos?: string[];
  stakeholders?: string;
  people?: ActionPersonSeed[];
}

export interface HydratedActionContext {
  directory: DirectoryPerson[];
  people: ContextPerson[];
  resolvedTagged: Array<{ name: string; email: string }>;
  companies: string[];
  focusCompany: string;
  contextNotes: string;
  /** BD/GTM track this action inherits from its workstream, reviewed source note or mailbox ([] when none). */
  tracks: ("BD" | "GTM")[];
}

function parseParticipantsList(s: string): ActionPersonSeed[] {
  return (s || "").split(";").map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = p.match(/^(.*?)\s*<([^>\s]+@[^>\s]+)>$/);
    if (m) return { name: (m[1] || "").trim(), email: (m[2] || "").trim().toLowerCase() };
    return p.includes("@") ? { name: "", email: p.toLowerCase() } : { name: p, email: "" };
  });
}

const splitList = (s?: string) => (s || "").split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean);

export async function hydrateActionContext(ref: ActionContextRef): Promise<HydratedActionContext> {
  const [{ peopleDirectory, reviewMap, personContext }, knowledge, store, sheets, { readFollowUpEdits }] = await Promise.all([
    import("./notes-inbox.server"),
    import("./knowledge.server"),
    import("./portco-store.server"),
    import("./sheets.server"),
    import("./follow-up-edit.server"),
  ]);

  const [rawDir, portcoRows, workstreams, records, activities, links, reviews, suggested, edits, undoneRaw] = await Promise.all([
    peopleDirectory().catch(() => []),
    sheets.buildPortfolioCompanies().catch(() => []),
    store.readWorkstreams().catch(() => []),
    knowledge.listKnowledgeRecords().catch(() => []),
    knowledge.listHarvestedActivities().catch(() => []),
    knowledge.listWorkstreamLinks().catch(() => []),
    reviewMap().catch(() => new Map<string, NoteReview>()),
    knowledge.listSuggestedContacts().catch(() => []),
    readFollowUpEdits().catch(() => new Map()),
    knowledge.getHarvestState("action-undone").catch(() => ""),
  ]);

  // Include DTC teammates in the resolution directory so "loop in Julia/Shane" resolves cleanly.
  const directory: DirectoryPerson[] = [
    ...rawDir.map((p) => ({ name: p.name, email: p.email, company: p.company, title: p.title || "", where: p.where })),
    ...CORE_TEAM.filter((t) => !rawDir.some((p) => p.email.toLowerCase() === t.email.toLowerCase())).map((t) => ({
      name: t.name, email: t.email, company: t.company, title: "DT Capital", where: "Team",
    })),
  ];

  const portcoNames = portcoRows.map((p) => p.name).filter(Boolean);
  const companyDomains = new Map<string, string[]>();
  for (const p of portcoRows) {
    const domains = [...companyDomainMap(p).keys()];
    if (domains.length) companyDomains.set(p.name.toLowerCase(), domains);
  }

  const recordById = new Map<string, KnowledgeRecord>(records.map((r) => [r.recordId, r]));
  const activityById = new Map<string, HarvestedActivity>(activities.map((a) => [a.activityId, a]));
  const taggedPeople: ActionPersonSeed[] = [...(ref.people || [])];
  const notePeople: ActionPersonSeed[] = [];
  const companies = new Set<string>([ref.company || "", ...(ref.portcos || [])].map((c) => c.trim()).filter(Boolean));
  const stakeholderParts: string[] = ref.stakeholders ? [ref.stakeholders] : [];
  const noteSections: string[] = [];

  let workstreamGid = (ref.workstreamGid || "").trim();
  if (!workstreamGid && ref.sourceId?.startsWith("ws:")) workstreamGid = ref.sourceId.slice(3);
  let eventUrid = (ref.eventUrid || parseEventRecordId(ref.sourceId) || parseEventRecordId(ref.recordId)).trim();

  // Walk up from sourceId / recordId across chained follow-ups to reach the source note or workstream.
  const visited = new Set<string>();
  const queue = [ref.recordId, ref.sourceId].map((x) => (x || "").trim()).filter(Boolean);
  let linkedRecord: KnowledgeRecord | undefined;

  for (let hop = 0; hop < 8 && queue.length; hop++) {
    const id = queue.shift()!;
    if (!id || visited.has(id)) continue;
    visited.add(id);
    if (id.startsWith("ws:")) {
      if (!workstreamGid) workstreamGid = id.slice(3);
      continue;
    }
    const parsedEv = parseEventRecordId(id);
    if (parsedEv) {
      if (!eventUrid) eventUrid = parsedEv;
      continue;
    }
    if (id.startsWith("contact:")) {
      const who = id.slice("contact:".length).trim();
      if (who.includes("@")) taggedPeople.push({ email: who });
      else if (who) taggedPeople.push({ name: who });
      continue;
    }
    const rec = recordById.get(id);
    if (rec && !linkedRecord) {
      linkedRecord = rec;
      continue;
    }
    const act = activityById.get(id);
    if (act) {
      const edit = edits.get(act.activityId);
      if (edit?.workstreamGid && !workstreamGid) workstreamGid = edit.workstreamGid;
      for (const c of splitList(edit?.company || act.portco)) companies.add(c);
      if (edit?.people?.length) {
        for (const p of edit.people) taggedPeople.push(p);
      } else if (act.person) {
        taggedPeople.push({ name: act.person });
      }
      if (id !== ref.sourceId && (act.title || act.summary)) {
        noteSections.push(`Earlier step (${act.date || act.createdAt?.slice(0, 10) || "prior"}): ${act.title}${act.summary && act.summary !== act.title ? ` — ${act.summary}` : ""}`);
      }
      if (act.recordId && !visited.has(act.recordId)) queue.push(act.recordId);
    }
  }

  // Hydrate the source meeting note / email record and its human review tags.
  if (linkedRecord) {
    const rv = reviews.get(linkedRecord.recordId);
    for (const c of splitList(linkedRecord.portco)) companies.add(c);
    for (const c of rv?.partners || []) if (c.trim()) companies.add(c.trim());
    for (const email of rv?.contacts || []) notePeople.push({ email });
    for (const p of parseParticipantsList(linkedRecord.participants)) notePeople.push(p);
    for (const p of meetingTitleDefaults(linkedRecord.title).people) notePeople.push(p);
    for (const s of suggested.filter((c) => c.recordId === linkedRecord!.recordId)) {
      notePeople.push({ name: s.name, email: s.email, company: s.company });
    }
    let ex: { people?: Array<{ name?: string; email?: string; company?: string }>; nextSteps?: Array<{ who?: string; whoEmail?: string; action?: string; dueDate?: string; portco?: string; partner?: string }> } = {};
    try { ex = JSON.parse(linkedRecord.extractedJson || "{}"); } catch { /* ignore */ }
    for (const p of ex.people || []) notePeople.push({ name: p.name || "", email: p.email || "", company: p.company || "" });
    const steps = rv?.nextSteps?.length ? rv.nextSteps : ex.nextSteps || [];
    for (const st of steps) {
      if (st.portco) for (const c of splitList(st.portco)) companies.add(c);
      if (st.partner) for (const c of splitList(st.partner)) companies.add(c);
      if (st.whoEmail) notePeople.push({ name: st.who || "", email: st.whoEmail });
      else if (st.who) notePeople.push({ name: st.who });
    }
    if (!workstreamGid) {
      const link = links.find((l) => l.recordId === linkedRecord!.recordId && (l.status === "confirmed" || l.status === "matched"));
      if (link?.workstreamGid) workstreamGid = link.workstreamGid;
      else if (rv?.workstream) {
        const byName = workstreams.find((w) => (w.name || w.rawName).toLowerCase() === rv.workstream.toLowerCase());
        if (byName) workstreamGid = byName.gid;
      }
    }
    noteSections.push([
      `Source note (${linkedRecord.date || ""}): ${linkedRecord.title}`,
      linkedRecord.summary ? `Summary: ${linkedRecord.summary}` : "",
      steps.length ? `Note next steps:\n${steps.slice(0, 8).map((s) => `- ${s.who ? `${s.who}: ` : ""}${s.action || ""}${s.dueDate ? ` (due ${s.dueDate})` : ""}`).join("\n")}` : "",
    ].filter(Boolean).join("\n"));
  }

  // Hydrate linked workstream (notes, Dell stakeholders, recent trail).
  const ws = workstreamGid ? workstreams.find((w) => w.gid === workstreamGid) : undefined;
  if (ws) {
    if (ws.company) companies.add(ws.company);
    if (ws.dellStakeholders) stakeholderParts.push(ws.dellStakeholders);
    const undone = new Set(undoneRaw.split(",").filter(Boolean));
    const trail = workstreamTrail({ gid: ws.gid, company: ws.company, segment: ws.segment, activities, links, undone, limit: 5 });
    noteSections.push([
      `Workstream: ${ws.company} – ${ws.name || ws.rawName} (${ws.segment})`,
      ws.dellStakeholders ? `Dell stakeholders: ${ws.dellStakeholders}` : "",
      ws.notes ? `Workstream notes: ${ws.notes}` : "",
      ws.traction ? `Traction: ${ws.traction}` : "",
      trail.length ? `Recent workstream activity:\n${trail.map((t) => `- ${t.date} [${t.label}] ${t.title}${t.person ? ` (${t.person})` : ""}`).join("\n")}` : "",
    ].filter(Boolean).join("\n"));
  } else if (companies.size > 0) {
    // Pull Dell stakeholders from active workstreams on the tagged PortCo(s) so first names resolve cleanly.
    const coKeys = new Set([...companies].map(portcoMatchKey).filter(Boolean));
    for (const w of workstreams) {
      if (w.dellStakeholders && coKeys.has(portcoMatchKey(w.company))) stakeholderParts.push(w.dellStakeholders);
    }
  }

  // For contact-sourced actions, pull recent notes involving that contact.
  if (ref.sourceKind === "contact" && ref.people?.[0]) {
    const p = ref.people[0];
    const history = await personContext({ name: p.name, email: p.email }).catch(() => []);
    if (history.length) {
      noteSections.push(`Recent notes with ${p.name || p.email}:\n${history.slice(0, 4).map((h) => `- ${h.date} ${h.title}: ${h.summary.slice(0, 260)}`).join("\n")}`);
    }
  }

  // Hydrate linked Event Planner event (metadata, attendees, and Actions Register log).
  if (eventUrid) {
    const { readPlannerEvents, readAttendees, readEventActions } = await import("./event-planner.server");
    const [plannerEvents, allAttendees, allEventActions] = await Promise.all([
      readPlannerEvents().catch(() => []),
      readAttendees().catch(() => []),
      readEventActions().catch(() => []),
    ]);
    const ev = plannerEvents.find((e) => e.urid === eventUrid);
    const evAttendees = allAttendees.filter((a) => a.eventUrid === eventUrid);
    const evActions = allEventActions.filter((a) => a.eventUrid === eventUrid);
    if (ev) {
      for (const c of ev.portcos) if (c.trim()) companies.add(c.trim());
      for (const c of ev.partners) if (c.trim()) companies.add(c.trim());
      for (const a of evAttendees) notePeople.push({ name: a.name, email: a.email });
      const matchedAct = evActions.find((a) => a.followUpId === ref.sourceId || a.id === ref.sourceId);
      if (matchedAct) {
        for (const p of matchedAct.people) taggedPeople.push({ name: p.name, email: p.email, company: p.company });
      }
      for (const act of evActions) {
        for (const p of act.people) notePeople.push({ name: p.name, email: p.email, company: p.company });
      }
      const undone = new Set(undoneRaw.split(",").filter(Boolean));
      const timeline = buildEventRegisterTimeline({
        eventUrid,
        actions: evActions,
        activities,
        legacyNotes: ev.notes,
        legacyActionsNeeded: ev.actionsNeeded,
        undone,
      });
      noteSections.push(formatEventContextText(ev, evAttendees, timeline));
    }
  }

  const companyList = [...companies];
  const focusCompany = (ref.company || ws?.company || companyList[0] || "").trim();
  const people = contextPeople(directory, {
    ...(focusCompany ? { company: focusCompany } : {}),
    companies: companyList,
    portcoNames,
    companyDomains,
    ...(stakeholderParts.length ? { stakeholders: stakeholderParts.join(", ") } : {}),
    taggedPeople,
    notePeople,
  });
  const resolvedTagged = resolveTaggedRecipients(taggedPeople, directory, people);

  const { inferActionTracks } = await import("@/lib/portdev-touches");
  const tracks = inferActionTracks({
    workstreamSegment: ws?.segment,
    reviewTracks: linkedRecord ? reviews.get(linkedRecord.recordId)?.activityTracks : undefined,
    sourceType: linkedRecord?.sourceType,
  });

  return {
    tracks,
    directory,
    people,
    resolvedTagged,
    companies: companyList,
    focusCompany,
    contextNotes: noteSections.filter(Boolean).join("\n\n").slice(0, 6000),
  };
}