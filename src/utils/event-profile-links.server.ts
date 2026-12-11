// Event attendee list → profile event links. The tracker attendee row is the source of
// truth; this mirrors its saved status onto the person's profile through the shared,
// duplicate-safe CRM "Events" link writer. Never edits people, events or attendee rows.
import { attendeesMatching, planProfileLinks, type UnlinkedAttendee } from "@/lib/attendee-profile-links";

export interface ProfileLinkResult {
  /** Links newly written (or, for a preview, that would be written). */
  linked: number;
  byEvent: Array<{ eventName: string; attended: number; invited: number }>;
  unlinked: UnlinkedAttendee[];
}

export async function linkAttendeesToProfiles(
  incoming: Array<{ eventUrid: string; name: string; email: string }> | "all",
  opts: { dryRun?: boolean } = {},
): Promise<ProfileLinkResult> {
  const [{ readPlannerEvents, readAttendees }, { peopleDirectory }, { ensureEventAttendanceBatch }] = await Promise.all([
    import("./event-planner.server"),
    import("./notes-inbox.server"),
    import("./sheets.server"),
  ]);
  const [events, tracker, directory] = await Promise.all([readPlannerEvents(), readAttendees(true), peopleDirectory()]);
  const rows = incoming === "all" ? tracker : attendeesMatching(tracker, incoming);
  const { links, unlinked } = planProfileLinks(rows, events, directory);
  if (!links.length) return { linked: 0, byEvent: [], unlinked };
  let pending: Array<{ eventName: string; type: string }> = [];
  await ensureEventAttendanceBatch(
    links.map((l) => ({
      email: l.email, urid: l.urid, eventName: l.eventName, type: l.type,
      ...(l.date ? { date: l.date } : {}),
      allowUridOnly: true, ensureCatalog: false,
    })),
    { ...opts, onPending: (rows) => { pending = rows; } },
  );
  const tally = new Map<string, { eventName: string; attended: number; invited: number }>();
  for (const p of pending) {
    const t = tally.get(p.eventName) || { eventName: p.eventName, attended: 0, invited: 0 };
    if (p.type === "attended") t.attended++; else t.invited++;
    tally.set(p.eventName, t);
  }
  return {
    linked: pending.length,
    byEvent: [...tally.values()].sort((a, b) => b.attended + b.invited - (a.attended + a.invited)),
    unlinked,
  };
}
