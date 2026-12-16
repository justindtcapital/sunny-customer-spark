import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";

export interface PortcoTableProfile {
  urid: string;
  company: string;
  owner: string;
  fields: Record<string, string>;
  archived: Record<string, string>;
  updatedAt: string;
  updatedBy: string;
}

/** Dashboard facts are read from Venture Pulse profiles and the shared Event Tracker. */
export const fetchPortfolioDashboardFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .inputValidator((d) => z.object({ fresh: z.boolean().default(false) }).parse(d))
  .handler(async ({ data }) => {
    const { fetchPortcoProfileFields } = await import("./portco-store.server");
    const { fetchTrackerPortfolioEvents } = await import("./tracker-events.server");
    const [profiles, events] = await Promise.all([fetchPortcoProfileFields(data.fresh), fetchTrackerPortfolioEvents()]);
    return {
      fieldsByCompanyName: Object.fromEntries([...profiles].map(([key, p]) => [key, p.fields])),
      namesByCompanyName: Object.fromEntries([...profiles].map(([key, p]) => [key, p.name])),
      eventsByCompanyName: Object.fromEntries(events),
    };
  });

/** Profile rows (with archived Asana fields) and per-workstream archives for the table views. */
export const fetchPortcoTableFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async (): Promise<{ profiles: PortcoTableProfile[]; workstreamArchives: Record<string, Record<string, string>>; error: string }> => {
    const { readProfiles, readWorkstreamArchives } = await import("./portco-store.server");
    try {
      const [profiles, workstreamArchives] = await Promise.all([readProfiles(), readWorkstreamArchives()]);
      return { profiles: profiles.map(({ row: _row, ...p }) => p), workstreamArchives, error: "" };
    } catch (e) {
      console.error("[portco-table] read failed", e);
      return { profiles: [], workstreamArchives: {}, error: e instanceof Error ? e.message : String(e) };
    }
  });

const cell = z.union([z.string().max(500), z.array(z.string().max(120)).max(30)]);

/** Save one profile cell (conflict-checked against the value the editor started from). */
export const saveProfileCellFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d) => z.object({ urid: z.string().max(80).optional(), company: z.string().min(1).max(200), field: z.string().min(1).max(80), original: cell, value: cell }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; profile: PortcoTableProfile } | { ok: false; error: string }> => {
    try {
      const { saveProfileFields } = await import("./portco-store.server");
      const { teamMemberFor } = await import("@/lib/user-ownership");
      const by = teamMemberFor(context.teamEmail)?.displayName || context.teamEmail;
      const { row: _row, ...profile } = await saveProfileFields({ urid: data.urid, company: data.company, changes: [{ field: data.field, original: data.original, value: data.value }] }, by);
      const { isLandscapesRelevantProfileField } = await import("@/lib/landscapes-payload");
      if (isLandscapesRelevantProfileField(data.field)) {
        const { notifyLandscapesInBackground } = await import("./landscapes-sync.server");
        await notifyLandscapesInBackground(`profile:${data.company}:${data.field}`, by);
      }
      return { ok: true, profile };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

/** Save a PortCo's short tagline and long description (the only editor for these fields). */
export const savePortcoDescriptionsFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d) => {
    const text = z.string().max(4000);
    return z.object({
      urid: z.string().max(80).optional(), name: z.string().min(1).max(200),
      tagline: z.string().max(300), description: text,
      expected: z.object({ tagline: text, description: text }),
    }).parse(d);
  })
  .handler(async ({ data, context }): Promise<{ ok: true; tagline: string; description: string; syncError?: string } | { ok: false; error: string }> => {
    try {
      const { savePortcoDescriptions } = await import("./portco-store.server");
      const { teamMemberFor } = await import("@/lib/user-ownership");
      const by = teamMemberFor(context.teamEmail)?.displayName || context.teamEmail;
      const { urid, ...rest } = data;
      const saved = await savePortcoDescriptions({ ...rest, ...(urid ? { urid } : {}) }, by);
      const { notifyLandscapesInBackground } = await import("./landscapes-sync.server");
      await notifyLandscapesInBackground(`description:${data.name}`, by);
      return { ok: true, ...saved };
    } catch (e) {
      console.error("[portco-descriptions] save failed", e);
      return { ok: false, error: e instanceof Error ? e.message : "Could not save" };
    }
  });
