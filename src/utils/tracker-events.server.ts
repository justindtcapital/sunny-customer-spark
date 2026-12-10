// Event Tracker-backed replacements for the retired Asana event reads (same shapes as before).
import { readAttendees, readPlannerEvents } from "./event-planner.server";
import { portfolioEventsByCompany, trackerEventAsLegacy } from "@/lib/event-views";
import type { AsanaEvent, PortfolioEvent } from "@/lib/types";
import { eventHeadcount } from "@/lib/event-planner";

/** All live (Confirmed/Completed) Tracker events in the legacy event shape. */
export async function fetchTrackerEvents(): Promise<AsanaEvent[]> {
  const today = new Date().toISOString().slice(0, 10);
  return (await readPlannerEvents()).map((e) => trackerEventAsLegacy(e, today)).filter((e): e is AsanaEvent => !!e);
}

/** Tracker events per PortCo (lower-cased company name), with the larger of the typed count and the attendee rows. */
export async function fetchTrackerPortfolioEvents(): Promise<Map<string, PortfolioEvent[]>> {
  const today = new Date().toISOString().slice(0, 10);
  const [events, attendees] = await Promise.all([readPlannerEvents(), readAttendees().catch(() => [])]);
  const rows = new Map<string, number>();
  for (const a of attendees) if (a.status !== "Invited") rows.set(a.eventUrid, (rows.get(a.eventUrid) || 0) + 1);
  return portfolioEventsByCompany(
    events
      .map((e) => trackerEventAsLegacy({ ...e, networkCount: eventHeadcount(e, rows.get(e.urid) || 0) }, today))
      .filter((e): e is AsanaEvent => !!e),
  );
}
