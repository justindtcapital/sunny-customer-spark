import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fetchTrackerEvents as fetchAllAsanaEvents, fetchTrackerPortfolioEvents as fetchPortfolioEvents } from "./tracker-events.server";
import { fetchPortcoProfileFields, readWorkstreams } from "./portco-store.server";
import { requireTeamAuth } from "./team-auth";
import type { Workstream } from "@/lib/workstream-parse";
import { buildActivities } from "./sheets.server";
import { loadAttributionCorrections } from "./activity-attribution.server";
import { applyAttributionCorrections } from "@/lib/activity-canonical";
import type { PortfolioEvent, AsanaEvent, AsanaActivity } from "@/lib/types";
import type { RecordedIntroduction } from "@/lib/portdev-touches";

export interface AsanaPortcoData {
  fieldsByCompanyName: Record<string, Record<string, string>>;
  /** Lowercased key -> original display name from the Asana portco project. */
  namesByCompanyName: Record<string, string>;
  eventsByCompanyName: Record<string, PortfolioEvent[]>;
}

// Bumping this version forces re-discovery on deploy when GIDs change.
const DISCOVERY_VERSION = "v2";
void DISCOVERY_VERSION;

export const fetchAsanaPortcoData = createServerFn({ method: "GET" }).handler(
  async (): Promise<AsanaPortcoData> => {
    try {
      const [fieldsMap, eventsMap] = await Promise.all([
        fetchPortcoProfileFields(),
        fetchPortfolioEvents(),
      ]);

      return {
        fieldsByCompanyName: Object.fromEntries(
          Array.from(fieldsMap.entries()).map(([k, v]) => [k, v.fields])
        ),
        namesByCompanyName: Object.fromEntries(
          Array.from(fieldsMap.entries()).map(([k, v]) => [k, v.name])
        ),
        eventsByCompanyName: Object.fromEntries(
          Array.from(eventsMap.entries()).map(([k, v]) => [k, v])
        ),
      };
    } catch (err) {
      console.error("[asana] fetchAsanaPortcoData failed:", err);
      return { fieldsByCompanyName: {}, namesByCompanyName: {}, eventsByCompanyName: {} };
    }
  }
);

// Flat list of all Asana events for the EventPicker + /events page.
export const fetchAsanaEvents = createServerFn({ method: "GET" }).handler(
  async (): Promise<AsanaEvent[]> => {
    try {
      return await fetchAllAsanaEvents();
    } catch (err) {
      console.error("[asana] fetchAsanaEvents failed:", err);
      return [];
    }
  }
);

// BD + GTM activities for display — read from the mirrored BD / GTM sheet tabs
// (populated by Sync activity from Asana + Gmail aliases). Attribution flags
// overlay immediately so a correction shows before the next sync rewrites the tab.
export const fetchAsanaActivities = createServerFn({ method: "GET" }).handler(
  async (): Promise<AsanaActivity[]> => {
    try {
      const activities = await buildActivities();
      const corrections = await loadAttributionCorrections().catch(() => []);
      return applyAttributionCorrections(activities, corrections);
    } catch (err) {
      console.error("[activity] fetchAsanaActivities (sheets) failed:", err);
      return [];
    }
  }
);

/**
 * BD + GTM activity for dashboards: the older BD / GTM tabs plus what Venture
 * Pulse records now (reviewed notes and email, Action with V.I.C., completed
 * follow-ups), each item once. Read-only.
 */
export const fetchPortdevActivitiesFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async (): Promise<{ activities: AsanaActivity[]; introductions: RecordedIntroduction[] }> => {
    const { listHarvestedActivities, listKnowledgeRecords } = await import("./knowledge.server");
    const { reviewMap, isRegisteredActivity } = await import("./notes-inbox.server");
    const { harvestedTouches, mergeTouches, recordedIntroductions } = await import("@/lib/portdev-touches");
    const { canonicalOwnerName, teamMemberFor } = await import("@/lib/user-ownership");
    const legacy = await buildActivities()
      .then(async (a) => applyAttributionCorrections(a, await loadAttributionCorrections().catch(() => [])))
      .catch((err) => { console.error("[activity] legacy BD/GTM read failed:", err); return [] as AsanaActivity[]; });
    try {
      const [rows, records, reviews] = await Promise.all([listHarvestedActivities(), listKnowledgeRecords(), reviewMap()]);
      const recordById = new Map(records.map((r) => [r.recordId, r]));
      const registered = (row: { recordId: string }) => isRegisteredActivity(recordById.get(row.recordId)?.sourceType || "", reviews.get(row.recordId));
      const recordOf = (id: string) => recordById.get(id);
      const { ACTION_OWNERS } = await import("@/lib/action-owners");
      const teamNames = ACTION_OWNERS.map((o) => o.name.toLowerCase());
      const introductions = recordedIntroductions(rows, {
        recordOf, registered,
        isTeammate: (name) => !!teamMemberFor(name),
        namesTeammate: (title) => teamNames.some((n) => title.toLowerCase().includes(n)),
      });
      const harvested = harvestedTouches(rows, {
        recordOf,
        reviewTracksOf: (id) => reviews.get(id)?.activityTracks,
        registered,
      }).map((a) => (a.owner ? { ...a, owner: canonicalOwnerName(a.owner) || a.owner } : a));
      return { activities: mergeTouches(legacy, harvested), introductions };
    } catch (err) {
      console.error("[activity] saved activity read failed:", err);
      return { activities: legacy, introductions: [] };
    }
  });

// Flat workstream list (Asana subtasks under each portco task) for the
// portfolio-company Workstreams panel and the investor dashboards.
export const fetchPortcoWorkstreamsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<Workstream[]> => {
    try {
      return await readWorkstreams();
    } catch (err) {
      console.error("[asana] fetchPortcoWorkstreamsFn failed:", err);
      return [];
    }
  },
);

// Clears the server-side Asana response cache so the next load reflects
// edits just made in Asana.
export const refreshAsanaCacheFn = createServerFn({ method: "POST" }).handler(async () => {
  const { clearAsanaCache } = await import("./asana.server");
  clearAsanaCache();
  return { ok: true };
});

const fieldValue = z.union([z.string().max(5000), z.array(z.string().max(64)).max(100)]);

const editorName = async (email: string) => (await import("@/lib/user-ownership")).teamMemberFor(email)?.displayName || email;

// Creates a workstream in Venture Pulse (never in Asana) under a PortCo or PortDev Ops.
export const createWorkstreamFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) =>
    z
      .object({
        company: z.string().min(1).max(200),
        urid: z.string().max(80).optional(),
        segment: z.enum(["GTM", "BD"]),
        name: z.string().min(1).max(200),
        owner: z.string().max(120).optional(),
        notes: z.string().max(20000).optional(),
        fields: z.record(z.string().max(80), fieldValue).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; workstream: Workstream } | { ok: false; error: string }> => {
    try {
      const { createWorkstream } = await import("./portco-store.server");
      const by = await editorName(context.teamEmail);
      // New workstreams belong to whoever creates them unless an owner is chosen.
      const owner = data.owner === undefined ? by : data.owner;
      return { ok: true, workstream: await createWorkstream({ ...data, owner }, by) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

// Permanently deletes one workstream row from Venture Pulse (logged, Dell statuses re-synced, notes untouched).
export const deleteWorkstreamFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({ gid: z.string().min(1).max(80) }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: true; gid: string; company: string; name: string } | { ok: false; error: string }> => {
    try {
      const { deleteWorkstream } = await import("./portco-store.server");
      const res = await deleteWorkstream(data.gid, await editorName(context.teamEmail));
      return { ok: true, gid: res.gid, company: res.company, name: res.name };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

// Saves workstream edits in Venture Pulse (only changed fields, conflict-checked, logged).
export const updateWorkstreamFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) =>
    z
      .object({
        gid: z.string().min(1).max(80),
        changes: z
          .array(
            z.object({
              gid: z.string().min(1).max(80),
              type: z.enum(["text", "number", "enum", "multi_enum", "date", "other"]),
              original: fieldValue,
              value: fieldValue,
            }),
          )
          .max(40),
        completed: z.boolean().optional(),
        title: z.object({ original: z.string().max(500), value: z.string().trim().min(1).max(200) }).optional(),
        owner: z.object({ original: z.string().max(120), value: z.string().max(120) }).optional(),
        notes: z.object({ original: z.string().max(20000), value: z.string().max(20000) }).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; workstream: Workstream } | { ok: false; error: string }> => {
    try {
      const { updateWorkstream } = await import("./portco-store.server");
      return { ok: true, workstream: await updateWorkstream(data, await editorName(context.teamEmail)) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
