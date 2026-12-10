import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { scopeMomentum, dedupeReminders, isContactTask, type HomeReminder } from "@/lib/home-momentum";
import { targetKeyOf } from "@/lib/types";
import { ownerMatches, teamMemberFor, teamProfile } from "@/lib/user-ownership";
import { resolveActionContact } from "@/lib/action-grouping";
import { coreAssignee } from "@/lib/team-next-steps";
import { applyFollowUpEdit } from "@/lib/follow-up-edit";
import { followUpOrigin, inheritedWorkstream } from "@/lib/action-thread";
import { inheritedEventUrid } from "@/lib/event-actions";
import { trackerEventAsLegacy } from "@/lib/event-views";

const input = z.object({ email: z.string().email(), scope: z.enum(["mine", "team"]) });

/** Real provider reads only: never substitute sample rows for unavailable KPIs. */
export const fetchHomeMomentum = createServerFn({ method: "POST" })
  .inputValidator((data: z.infer<typeof input>) => input.parse(data))
  .handler(async ({ data }) => {
    const sheets = await import("./sheets.server");
    const { readPlannerEvents, readEventActions } = await import("./event-planner.server");
    const store = await import("./portco-store.server");
    const campaignsStore = await import("./campaigns.server");
    const inbox = await import("./notes-inbox.server");
    const knowledge = await import("./knowledge.server");
    const errors: string[] = [];
    async function read<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
      try { return await fn(); } catch (error) { console.error(`[home] ${label}`, error); errors.push(label); return fallback; }
    }
    // Bounded batches avoid competing with the Worker outbound-connection limit.
    const [rawContacts, targets, companies] = await Promise.all([
      read("Network", sheets.buildContacts, []), read("Prospecting", sheets.buildTargets, []), read("PortCo", sheets.buildPortfolioCompanies, []),
    ]);
    // PortCo people aren't rated, so the homepage pyramid must know who they are.
    const { markPortCoContacts } = await import("@/lib/contact-kind");
    const contacts = markPortCoContacts(rawContacts, companies.map((c) => c.name));
    const [plannerEvents, eventActions, workstreams, campaigns] = await Promise.all([
      read("Events", () => readPlannerEvents(), []),
      read("Event actions", () => readEventActions(), []),
      read("Workstreams", () => store.readWorkstreams(), []),
      read("Campaigns", campaignsStore.listCampaigns, []),
    ]);
    const todayIso = new Date().toISOString().slice(0, 10);
    const eventRows = plannerEvents
      .map((e) => trackerEventAsLegacy(e, todayIso))
      .filter((e): e is NonNullable<typeof e> => !!e);
    const uniqueEvents = new Map<string, typeof eventRows[number]>();
    for (const event of eventRows) {
      if (event.gid.startsWith("app-") || event.type === "meeting") continue;
      const key = `${event.name.trim().toLowerCase()}|${event.date.trim()}`;
      if (!uniqueEvents.has(key)) uniqueEvents.set(key, event);
    }
    const events = [...uniqueEvents.values()];
    const index = await read("Ownership", () => sheets.buildOwnershipIndex(data.email), { email: data.email, firstName: "", displayName: "", ownedGids: [] as string[] });
    const members = await read("Campaign reminders", () => campaignsStore.listMembers(), []);
    const owner = data.scope === "mine" ? teamProfile(data.email)?.displayName : undefined;
    const notes = await read("Notes", () => inbox.listNotesInbox(false, owner, "notes"), []);
    const emails = await read("Email review", () => inbox.listNotesInbox(false, owner, "activity"), []);
    const noteHistory = await read("Note history", () => inbox.listNotesInbox(true, owner, "notes"), []);
    const emailHistory = await read("Email history", () => inbox.listNotesInbox(true, owner, "activity"), []);
    const records = await read("Knowledge dates", knowledge.listKnowledgeRecords, []);
    const activities = await read("Note follow-ups", knowledge.listHarvestedActivities, []);
    const reviews = await read("Follow-up state", inbox.reviewMap, new Map());
    const scoped = scopeMomentum({ contacts, targets, companies, events, workstreams, campaigns, members, ownedGids: index.ownedGids }, data.scope, data.email);
    const profile = teamProfile(data.email);
    const matches = (who?: string) => data.scope === "team" || (!!profile && ownerMatches(who, profile));
    const reminders: HomeReminder[] = [];
    // Build reminders before filtering by relationship scope: task owner wins.
    for (const c of contacts) {
      const outstanding = c.interactions.filter((i) => i.isFollowUp && !i.followUpComplete && isContactTask(i.sourceRef));
      for (const i of outstanding) {
        const who = i.owner || c.prime;
        reminders.push({ id: `${c.id}:${i.id}`, person: c.name, company: c.company, email: c.email, owner: who, due: i.followUpDue || "", source: "Network", summary: i.summary, originalNote: i.summary, date: i.date });
      }
      if (c.followUpPending && !c.interactions.some((i) => i.isFollowUp && !i.followUpComplete)) reminders.push({ id: `flag:${c.id}`, person: c.name, company: c.company, email: c.email, owner: c.prime, due: "", source: "Network", summary: `Follow up with ${c.name}` });
    }
    for (const t of targets) if (t.followUp) reminders.push({ id: `target:${t.id}`, person: t.name, company: t.company, email: t.email, targetKey: targetKeyOf(t), owner: t.prime || "", due: t.followUpDue || "", source: "Prospecting", summary: t.campaign || "Prospecting follow-up" });
    for (const m of members) {
      if (!m.followUpDue) continue;
      const campaign = campaigns.find((c) => c.id === m.campaignId);
      if (!campaign || campaign.status === "closed") continue;
      const target = targets.find((t) => targetKeyOf(t) === m.personKey || (!!m.email && t.email?.toLowerCase() === m.email.toLowerCase()));
      const contact = contacts.find((c) => c.urid === m.personKey || (!!m.email && c.email.toLowerCase() === m.email.toLowerCase()));
      if (m.kind === "prospect" && target && !target.followUp) continue;
      if (m.kind === "network" && contact && !contact.followUpPending && !contact.interactions.some((i) => i.isFollowUp && !i.followUpComplete)) continue;
      // An undated legacy campaign interaction is replaced by its dated member reminder.
      if (contact) {
        const legacy = reminders.findIndex((r) => r.email === contact.email && !r.due && r.summary.includes(`"${campaign.name}"`));
        if (legacy >= 0) reminders.splice(legacy, 1);
      }
      reminders.push({ id: `campaign:${m.campaignId}:${m.personKey}`, person: m.name, company: m.company, email: m.email, targetKey: target ? targetKeyOf(target) : undefined, campaignId: m.campaignId, owner: m.followUpOwner, due: m.followUpDue, source: "Campaign", summary: campaign.name });
    }
    const sources = new Map(records.map((r) => [r.recordId, r.sourceType]));
    const recordById = new Map(records.map((r) => [r.recordId, r]));
    const activityById = new Map(activities.map((a) => [a.activityId, a]));
    const plannerEventByUrid = new Map(plannerEvents.map((e) => [e.urid, e]));
    const eventActionByFollowUp = new Map(eventActions.filter((a) => a.followUpId).map((a) => [a.followUpId, a]));
    const priorActivity = (id: string) => {
      const p = activityById.get(id);
      return p ? { recordId: p.recordId } : undefined;
    };
    const findChainedEventAction = (actId: string, recId: string) => {
      const direct = eventActionByFollowUp.get(actId);
      if (direct) return direct;
      let id = recId;
      for (let hop = 0; hop < 6 && id; hop++) {
        const hit = eventActionByFollowUp.get(id);
        if (hit) return hit;
        id = activityById.get(id)?.recordId || "";
      }
      return undefined;
    };
    for (const a of activities) {
      if (a.track !== "Follow-up" || a.type !== "follow-up" || a.resolved) continue;
      if (!inbox.isRegisteredActivity(sources.get(a.recordId) || "", reviews.get(a.recordId))) continue;
      const evUrid = inheritedEventUrid(a.recordId, priorActivity);
      const ev = evUrid ? plannerEventByUrid.get(evUrid) : undefined;
      const evAct = evUrid ? findChainedEventAction(a.activityId, a.recordId) : undefined;
      const assignedOwner = evUrid ? a.owner : (coreAssignee(a.person)?.email || a.owner);
      const baseOrigin = followUpOrigin(a, recordById.get(a.recordId), activityById.get(a.recordId));
      const origin = evUrid && a.recordId.startsWith("event:")
        ? { ...baseOrigin, label: "Event", title: ev?.name || evAct?.eventName || "Event" }
        : baseOrigin;
      const evPeople = evAct?.people?.length ? evAct.people.map((p) => ({ name: p.name, email: p.email })) : undefined;
      reminders.push({
        id: a.activityId,
        activityId: a.activityId,
        recordId: a.recordId,
        person: evUrid ? a.person : (a.person || a.title),
        company: a.portco,
        owner: assignedOwner,
        due: a.date || "",
        source: evUrid ? "Event" : "Notes",
        summary: a.title,
        sourceUrl: a.sourceUrl,
        date: a.createdAt || undefined,
        origin,
        ...(evPeople ? { people: evPeople } : {}),
        ...(evUrid ? {
          eventUrid: evUrid,
          eventName: ev?.name || evAct?.eventName || "Event",
          eventDate: ev?.start || "",
          eventLocation: ev?.location || "",
          eventStatus: ev?.dtcStatus || ev?.status || "",
        } : {}),
      });
    }
    const recordDates = new Map(records.map((r) => [r.recordId, r.createdAt]));
    const { readFollowUpEdits } = await import("./follow-up-edit.server");
    const edits = await read("Task edits", readFollowUpEdits, new Map());
    const directory = [...contacts, ...targets].map((p) => ({ name: p.name || "", email: p.email || "", company: p.company || "" }));
    // A follow-up scheduled from an earlier step stays on that step's workstream (read-time, never written).
    const priorStep = (id: string) => { const p = activityById.get(id); return p ? { recordId: p.recordId, workstreamGid: edits.get(id)?.workstreamGid || undefined } : undefined; };
    const { inferActionTracks } = await import("@/lib/portdev-touches");
    const segmentByGid = new Map(workstreams.map((w) => [w.gid, w.segment as string]));
    const trackEvidence = (r: HomeReminder) => {
      const gid = r.workstreamGid || (r.recordId?.startsWith("ws:") ? r.recordId.slice(3) : "");
      // Walk back through chained steps to the note or email this follow-up came from.
      let id = r.recordId || "";
      let priorTrack = "";
      for (let hop = 0; hop < 6 && id && !recordById.has(id); hop++) {
        const prior = activityById.get(id);
        if (!prior) break;
        if (!priorTrack && (prior.track === "BD" || prior.track === "GTM")) priorTrack = prior.track;
        id = prior.recordId;
      }
      return {
        workstreamSegment: gid ? segmentByGid.get(gid) : undefined,
        reviewTracks: reviews.get(id)?.activityTracks,
        priorTrack,
        sourceType: sources.get(id),
      };
    };
    const editedReminders = dedupeReminders(reminders).map((r) => applyFollowUpEdit(r, edits.get(r.id)))
      .map((r) => r.workstreamGid || !r.recordId || r.recordId.startsWith("ws:") ? r : (() => { const gid = inheritedWorkstream(r.recordId!, priorStep); return gid ? { ...r, workstreamGid: gid } : r; })())
      .map((r) => {
        // A follow-up nobody tagged BD/GTM opens with its workstream's, source note's or mailbox's track (read-time, never written).
        if (r.tracks?.length) return r;
        const tracks = inferActionTracks(trackEvidence(r));
        return tracks.length ? { ...r, tracks } : r;
      })
      .filter((r) => matches(r.owner))
      .map((r) => {
        // Read-time grouping only: the outside person's company, never written back.
        const hit = resolveActionContact(r, directory, (x) => !!teamMemberFor(x));
        return hit ? { ...r, groupCompany: hit.company, contactName: hit.name } : r;
      });
    return { ...scoped, notes: notes.map((n) => ({ ...n, importedAt: recordDates.get(n.recordId) || "" })), emails: emails.map((n) => ({ ...n, importedAt: recordDates.get(n.recordId) || "" })), history: [...noteHistory, ...emailHistory].filter((n) => n.review?.status !== "skipped").map((n) => ({ ...n, importedAt: recordDates.get(n.recordId) || "" })), reminders: editedReminders, errors, asOf: new Date().toISOString() };
  });

export const completeHomeNoteFollowUp = createServerFn({ method: "POST" })
  // resolved: false reopens it (Undo in My Actions).
  .inputValidator((data: { activityId: string; resolved?: boolean }) => z.object({ activityId: z.string().min(1).max(100), resolved: z.boolean().optional() }).parse(data))
  .handler(async ({ data }) => {
    const { resolveHarvestedActivity } = await import("./knowledge.server");
    return { success: await resolveHarvestedActivity(data.activityId, data.resolved !== false) };
  });