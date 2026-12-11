import type { PlannerAttendee, PlannerEvent } from "./event-planner";

export const EVENT_RECORD_PREFIX = "event:";

export interface EventActionPerson {
  name: string;
  email: string;
  company: string;
}

export interface EventActionEntry {
  id: string;
  eventUrid: string;
  eventName: string;
  date: string;
  author: string;
  note: string;
  people: EventActionPerson[];
  followUpId: string;
  followUpTitle: string;
  followUpDue: string;
  followUpOwner: string;
  createdAt: string;
  /** Set when the text was edited after logging (newest edit). */
  editedBy?: string;
  editedAt?: string;
}

/** Source Ref stamped on the copy of an event note kept on each tagged person's profile. */
export function eventActionTrailRef(actionId: string): string {
  return `event-action:${actionId}`;
}

/** Wording of that profile copy; rebuilt on every edit so the profile always shows the event's current note. */
export function eventActionTrailSummary(e: { eventName: string; note: string; followUpTitle?: string; followUpDue?: string }): string {
  return [
    `[Event: ${e.eventName}]`,
    e.note.trim(),
    e.followUpTitle ? `Next step: ${e.followUpTitle}${e.followUpDue ? ` (due ${e.followUpDue})` : ""}` : "",
  ].filter(Boolean).join(" — ").slice(0, 1500);
}

/**
 * "Event Actions" rows → entries. The first row for an Action ID is the entry; later rows
 * with the same ID and an Edited At stamp are text edits, and the newest edit's text shows.
 * Rows repeated without an edit stamp (retried saves) are ignored.
 */
export function collapseEventActionRows(rows: string[][]): EventActionEntry[] {
  const byId = new Map<string, EventActionEntry>();
  for (const r of rows) {
    const id = (r[0] || "").trim();
    const eventUrid = (r[1] || "").trim();
    if (!id || !eventUrid) continue;
    const prev = byId.get(id);
    if (!prev) {
      const editedAt = (r[13] || "").trim();
      byId.set(id, {
        id,
        eventUrid,
        eventName: (r[2] || "").trim(),
        date: (r[3] || "").trim(),
        author: (r[4] || "").trim(),
        note: r[5] || "",
        people: parseTaggedPeopleJson(r[6]),
        followUpId: (r[7] || "").trim(),
        followUpTitle: (r[8] || "").trim(),
        followUpDue: (r[9] || "").trim(),
        followUpOwner: (r[10] || "").trim(),
        createdAt: (r[11] || "").trim(),
        ...(editedAt ? { editedBy: (r[12] || "").trim(), editedAt } : {}),
      });
      continue;
    }
    const editedAt = (r[13] || "").trim();
    if (!editedAt || prev.eventUrid !== eventUrid || (prev.editedAt && editedAt < prev.editedAt)) continue;
    prev.note = r[5] || "";
    prev.editedBy = (r[12] || "").trim();
    prev.editedAt = editedAt;
  }
  return [...byId.values()];
}

export interface EventActivityRow {
  activityId: string;
  recordId: string;
  date: string;
  track: string;
  type: string;
  title: string;
  portco: string;
  person: string;
  owner: string;
  summary: string;
  createdAt: string;
  resolved?: boolean;
  resolvedAt?: string;
}

export interface EventTimelineItem {
  id: string;
  kind: "register" | "activity" | "legacy-note" | "legacy-action";
  date: string;
  createdAt: string;
  author: string;
  note: string;
  people: EventActionPerson[];
  followUpId?: string;
  followUpTitle?: string;
  followUpDue?: string;
  followUpOwner?: string;
  resolved?: boolean;
  resolvedAt?: string;
  editedBy?: string;
  editedAt?: string;
}

export function eventRecordId(urid: string): string {
  return `${EVENT_RECORD_PREFIX}${urid.trim()}`;
}

export function parseEventRecordId(recordId?: string): string {
  const s = (recordId || "").trim();
  return s.startsWith(EVENT_RECORD_PREFIX) ? s.slice(EVENT_RECORD_PREFIX.length).trim() : "";
}

/** Walks chained follow-up recordIds (up to 6 hops) back to an event:<urid> origin. */
export function inheritedEventUrid(
  recordId: string,
  prior: (id: string) => { recordId: string } | undefined,
): string {
  let id = (recordId || "").trim();
  for (let hop = 0; hop < 6 && id; hop++) {
    const direct = parseEventRecordId(id);
    if (direct) return direct;
    const p = prior(id);
    if (!p) return "";
    id = (p.recordId || "").trim();
  }
  return "";
}

/** Normalizes and deduplicates tagged people on an event action. */
export function sanitizeTaggedPeople(people: Array<Partial<EventActionPerson>> | undefined): EventActionPerson[] {
  if (!Array.isArray(people)) return [];
  const seen = new Set<string>();
  const out: EventActionPerson[] = [];
  for (const p of people) {
    const name = (p.name || "").trim();
    const email = (p.email || "").trim().toLowerCase();
    const company = (p.company || "").trim();
    if (!name && !email) continue;
    const key = email || name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: name || email, email, company });
  }
  return out;
}

/** Safely parses stored Tagged People JSON from the Event Actions tab. */
export function parseTaggedPeopleJson(raw: string | undefined): EventActionPerson[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? sanitizeTaggedPeople(parsed as Partial<EventActionPerson>[]) : [];
  } catch {
    return [];
  }
}

/**
 * Combines Event Actions rows, Harvested Activities tied to this event (including
 * completions / chained follow-ups from My Actions), and legacy Notes / Actions Needed
 * into a single deduped timeline (newest first, legacy entries pinned at the bottom).
 */
export function buildEventRegisterTimeline(input: {
  eventUrid: string;
  actions: EventActionEntry[];
  activities: EventActivityRow[];
  legacyNotes?: string;
  legacyActionsNeeded?: string;
  undone?: Set<string>;
}): EventTimelineItem[] {
  const { eventUrid, actions, activities, legacyNotes, legacyActionsNeeded, undone = new Set<string>() } = input;
  const byId = new Map(activities.map((a) => [a.activityId, a]));
  const prior = (id: string) => {
    const a = byId.get(id);
    return a ? { recordId: a.recordId } : undefined;
  };
  const forEvent = actions.filter((a) => a.eventUrid === eventUrid);
  const claimedActivityIds = new Set<string>();
  const items: EventTimelineItem[] = [];

  for (const entry of forEvent) {
    const fu = entry.followUpId ? byId.get(entry.followUpId) : undefined;
    if (entry.followUpId) claimedActivityIds.add(entry.followUpId);
    items.push({
      id: entry.id,
      kind: "register",
      date: entry.date || entry.createdAt.slice(0, 10),
      createdAt: entry.createdAt || entry.date,
      author: entry.author,
      note: entry.note,
      people: entry.people,
      ...(entry.editedAt ? { editedBy: entry.editedBy || "", editedAt: entry.editedAt } : {}),
      ...(entry.followUpId ? {
        followUpId: entry.followUpId,
        followUpTitle: fu?.title || entry.followUpTitle,
        followUpDue: fu?.date ?? entry.followUpDue,
        followUpOwner: fu?.owner || entry.followUpOwner || entry.author,
        resolved: fu ? !!fu.resolved : false,
        resolvedAt: fu?.resolvedAt || "",
      } : {}),
    });
  }

  // Include My Actions activity rows (completions, V.I.C. emails, chained follow-ups) for this event.
  for (const a of activities) {
    if (claimedActivityIds.has(a.activityId)) continue;
    if (inheritedEventUrid(a.recordId, prior) !== eventUrid) continue;
    const actionBase = a.activityId.startsWith("action:") ? a.activityId.split(":").slice(0, 2).join(":") : "";
    if (actionBase && undone.has(actionBase)) continue;
    const isFollowUp = a.track === "Follow-up" && a.type === "follow-up";
    const people = (a.person || "")
      .split(/\s*,\s*/)
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => ({ name, email: "", company: "" }));
    items.push({
      id: `act:${a.activityId}`,
      kind: "activity",
      date: (a.createdAt || a.date || "").slice(0, 10),
      createdAt: a.createdAt || a.date || "",
      author: a.owner,
      note: isFollowUp ? (a.summary !== a.title ? a.summary : "") : (a.summary || a.title),
      people,
      ...(isFollowUp ? {
        followUpId: a.activityId,
        followUpTitle: a.title,
        followUpDue: a.date || "",
        followUpOwner: a.owner,
        resolved: !!a.resolved,
        resolvedAt: a.resolvedAt || "",
      } : {}),
    });
  }

  items.sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date));

  // Legacy fields stay pinned at the bottom as historical entries so nothing is ever lost.
  if (legacyActionsNeeded?.trim()) {
    items.push({
      id: `legacy:actions:${eventUrid}`,
      kind: "legacy-action",
      date: "",
      createdAt: "",
      author: "Historical",
      note: legacyActionsNeeded.trim(),
      people: [],
    });
  }
  if (legacyNotes?.trim()) {
    items.push({
      id: `legacy:notes:${eventUrid}`,
      kind: "legacy-note",
      date: "",
      createdAt: "",
      author: "Historical",
      note: legacyNotes.trim(),
      people: [],
    });
  }

  return items;
}

/** Concise event context block for Action with V.I.C. drafting. */
export function formatEventContextText(
  event: Pick<PlannerEvent, "name" | "start" | "end" | "location" | "status" | "dtcStatus" | "portcos" | "partners" | "notes" | "actionsNeeded">,
  attendees: Pick<PlannerAttendee, "name" | "email" | "status">[],
  timeline: Pick<EventTimelineItem, "date" | "author" | "note" | "people" | "followUpTitle" | "followUpDue" | "resolved">[],
): string {
  const dates = event.start ? (event.end && event.end !== event.start ? `${event.start} to ${event.end}` : event.start) : "";
  const attList = attendees.slice(0, 15).map((a) => `${a.name || a.email}${a.status ? ` (${a.status})` : ""}`).join(", ");
  const logLines = timeline.slice(0, 8).map((t) => {
    const who = t.people.length ? ` [with ${t.people.map((p) => p.company ? `${p.name} (${p.company})` : p.name).join(", ")}]` : "";
    const fu = t.followUpTitle ? ` · Follow-up${t.resolved ? " (done)" : ""}: ${t.followUpTitle}${t.followUpDue ? ` (due ${t.followUpDue})` : ""}` : "";
    return `- ${t.date || "Historical"} (${t.author || "Team"})${who}: ${t.note || t.followUpTitle || ""}${t.note && fu ? fu : ""}`;
  });
  return [
    `Event: ${event.name}`,
    dates ? `Dates: ${dates}` : "",
    event.location ? `Location: ${event.location}` : "",
    (event.dtcStatus || event.status) ? `Status: ${event.dtcStatus || event.status}` : "",
    event.portcos.length ? `PortCos: ${event.portcos.join(", ")}` : "",
    event.partners.length ? `Partners: ${event.partners.join(", ")}` : "",
    attList ? `Attendees (${attendees.length}): ${attList}` : "",
    logLines.length ? `Event actions log:\n${logLines.join("\n")}` : "",
  ].filter(Boolean).join("\n");
}