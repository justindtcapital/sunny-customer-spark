// Pure planner: which profile event links follow from an event's attendee list.
// The Event Tracker attendee row is the source; the profile link mirrors its status
// (Attended → attended; Invited/Registered → invited, never attended).
export type ProfileLinkType = "attended" | "invited";

export interface TrackerAttendee { eventUrid: string; name: string; email: string; status: string; date?: string }
export interface DirectoryPerson { urid: string; name: string; email: string }
export interface LinkEvent { urid: string; name: string; start?: string }
export interface ProfileLink {
  urid: string; email: string; personName: string;
  eventUrid: string; eventName: string; type: ProfileLinkType; date: string;
}
export interface UnlinkedAttendee { name: string; email: string; eventUrid: string; reason: "not-found" | "ambiguous" }

const norm = (s: string) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");
const emailsOf = (s: string) => (s || "").split(/[;,\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@"));
const isIso = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Blank reads as Attended (the tracker's default); unknown statuses create no profile link. */
export function profileLinkType(status: string): ProfileLinkType | null {
  const s = norm(status);
  if (!s || s === "attended") return "attended";
  if (s === "invited" || s === "registered") return "invited";
  return null;
}

/** Tracker rows for the same (event, person) as the rows just submitted — so links follow the saved status. */
export function attendeesMatching<T extends TrackerAttendee>(tracker: T[], incoming: Array<{ eventUrid: string; name: string; email: string }>): T[] {
  const keys = new Set<string>();
  for (const a of incoming) {
    for (const e of emailsOf(a.email)) keys.add(`${a.eventUrid}|e:${e}`);
    if (norm(a.name)) keys.add(`${a.eventUrid}|n:${norm(a.name)}`);
  }
  return tracker.filter((t) => emailsOf(t.email).some((e) => keys.has(`${t.eventUrid}|e:${e}`)) || (!!norm(t.name) && keys.has(`${t.eventUrid}|n:${norm(t.name)}`)));
}

export function planProfileLinks(
  attendees: TrackerAttendee[],
  events: LinkEvent[],
  directory: DirectoryPerson[],
): { links: ProfileLink[]; unlinked: UnlinkedAttendee[] } {
  const eventBy = new Map(events.map((e) => [e.urid, e]));
  const byEmail = new Map<string, DirectoryPerson[]>();
  const byName = new Map<string, DirectoryPerson[]>();
  const push = (m: Map<string, DirectoryPerson[]>, k: string, p: DirectoryPerson) => {
    const list = m.get(k) || [];
    if (!list.some((x) => (x.urid || x.email) === (p.urid || p.email))) list.push(p);
    m.set(k, list);
  };
  for (const p of directory) {
    if (!p.urid && !emailsOf(p.email).length) continue;
    for (const e of emailsOf(p.email)) push(byEmail, e, p);
    if (norm(p.name)) push(byName, norm(p.name), p);
  }
  const best = new Map<string, ProfileLink>();
  const unlinked: UnlinkedAttendee[] = [];
  for (const a of attendees) {
    const type = profileLinkType(a.status);
    const event = eventBy.get(a.eventUrid);
    if (!type || !event || !event.name.trim()) continue;
    const emails = emailsOf(a.email);
    // Email first; a name alone links only when exactly one saved person carries it.
    const candidates = emails.length
      ? [...new Map(emails.flatMap((e) => byEmail.get(e) || []).map((p) => [p.urid || p.email, p])).values()]
      : byName.get(norm(a.name)) || [];
    const person = candidates.length === 1 ? candidates[0] : undefined;
    if (!person) {
      unlinked.push({ name: a.name, email: a.email, eventUrid: a.eventUrid, reason: candidates.length > 1 ? "ambiguous" : "not-found" });
      continue;
    }
    const key = `${person.urid || person.email}|${event.urid}`;
    const prev = best.get(key);
    if (prev && (prev.type === "attended" || type === "invited")) continue;
    best.set(key, {
      urid: person.urid, email: person.email, personName: person.name || a.name,
      eventUrid: event.urid, eventName: event.name.trim(), type,
      date: isIso(event.start) ? event.start! : isIso(a.date) ? a.date! : "",
    });
  }
  return { links: [...best.values()], unlinked };
}
