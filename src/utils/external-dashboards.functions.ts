import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";
import { requireVerifiedEmail } from "./external-auth";
import { TOKEN_PATTERN, OCTO_NOTES_MAX, isViewerEmail, normalizeViewerEmail, validateViewerEdit, type ExternalCompany } from "@/lib/external-dashboard";
import { OCTO_FIELD, OCTO_NOTES_FIELD, OCTO_OPTIONS } from "@/lib/dell-octo";
import { allowedTeamEmail } from "@/lib/team-access";
import { portCoKey } from "@/lib/portco-canonical";

const Token = z.string().regex(TOKEN_PATTERN);

/** Public: ask for a sign-in link. Always answers the same, whether or not the address is allowed. */
export const requestExternalLinkFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ token: Token, email: z.string().trim().email().max(200) }).parse(d))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    try {
      const { sendViewerLink } = await import("./external-dashboards.server");
      await sendViewerLink(data.token, data.email, allowedTeamEmail(data.email));
    } catch (e) {
      console.error("[external-dashboard] link request failed", e);
    }
    return { ok: true };
  });

export type ExternalDashboardView =
  | { ok: false; reason: "unavailable" | "error" }
  | { ok: true; title: string; canManage: boolean; viewerEmail: string; showNotes: boolean; editable: string[]; octoOptions: string[]; notesMax: number; companies: ExternalCompany[] };

/** One external dashboard for its verified viewer (or the team): whitelisted fields only. */
export const fetchExternalDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireVerifiedEmail])
  .inputValidator((d) => z.object({ token: Token }).parse(d))
  .handler(async ({ data, context }): Promise<ExternalDashboardView> => {
    const { dashboardForCaller, readOctoView } = await import("./external-dashboards.server");
    try {
      const found = await dashboardForCaller(data.token, context);
      if (!found) return { ok: false, reason: "unavailable" };
      const companies = await readOctoView(found.dashboard);
      return {
        ok: true, title: found.dashboard.title, canManage: !!context.teamEmail, viewerEmail: context.email, showNotes: found.dashboard.show_notes,
        editable: found.dashboard.editable_fields, octoOptions: [...OCTO_OPTIONS], notesMax: OCTO_NOTES_MAX, companies,
      };
    } catch (e) {
      console.error("[external-dashboard] read failed", e);
      return { ok: false, reason: "error" };
    }
  });

/** Save one viewer edit (OCTO status or OCTO notes) for a company on this dashboard; nothing else can be written. */
export const saveExternalFieldFn = createServerFn({ method: "POST" })
  .middleware([requireVerifiedEmail])
  .inputValidator((d) => z.object({
    token: Token, company: z.string().min(1).max(200), field: z.enum([OCTO_FIELD, OCTO_NOTES_FIELD]),
    original: z.string().max(OCTO_NOTES_MAX + 200), value: z.string().max(OCTO_NOTES_MAX + 200),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; value: string } | { ok: false; error: string; conflict?: boolean }> => {
    const { dashboardForCaller, readOctoView, recordViewerEdit } = await import("./external-dashboards.server");
    try {
      const found = await dashboardForCaller(data.token, context);
      if (!found) return { ok: false, error: "This dashboard is not available for this account." };
      const check = validateViewerEdit({ field: data.field, value: data.value, company: data.company, editableFields: found.dashboard.editable_fields, companies: found.dashboard.companies });
      if (!check.ok) return check;
      // The company must also be one this dashboard actually shows (selected and with open work).
      const company = (await readOctoView(found.dashboard)).find((c) => c.key === portCoKey(data.company));
      if (!company) return { ok: false, error: "That company isn't on this dashboard." };
      const { saveProfileFields } = await import("./portco-store.server");
      const { teamMemberFor } = await import("@/lib/user-ownership");
      const by = context.teamEmail ? teamMemberFor(context.teamEmail)?.displayName || context.teamEmail : `${context.email} (external dashboard)`;
      await saveProfileFields({ company: company.company, changes: [{ field: data.field, original: data.original, value: check.value }] }, by);
      if (data.original.trim() !== check.value) await recordViewerEdit({ dashboardId: found.dashboard.id, email: context.email, company: company.company, field: data.field, before: data.original.trim(), after: check.value });
      return { ok: true, value: check.value };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/changed by someone else/i.test(message)) return { ok: false, conflict: true, error: "This was changed by someone else. The latest value is shown; please try again." };
      console.error("[external-dashboard] save failed", e);
      return { ok: false, error: "That couldn't be saved. Please try again." };
    }
  });

// ─── Team management ────────────────────────────────────────────────

export interface ExternalDashboardAdmin {
  id: string; token: string; kind: string; title: string; audience: string; companies: string[]; active: boolean;
  viewers: string[]; updatedBy: string; updatedAt: string;
  edits: Array<{ email: string; company: string; field: string; before: string; after: string; at: string }>;
}

export const listExternalDashboardsFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async ({ context }): Promise<{ dashboards: ExternalDashboardAdmin[]; error: string }> => {
    const [dash, viewers, edits] = await Promise.all([
      context.supabase.from("external_dashboards").select("id, token, kind, title, audience, companies, active, updated_by, updated_at").order("created_at").limit(200),
      context.supabase.from("external_dashboard_viewers").select("dashboard_id, email").order("email").limit(2000),
      context.supabase.from("external_dashboard_edits").select("dashboard_id, viewer_email, company, field, old_value, new_value, created_at").order("created_at", { ascending: false }).limit(300),
    ]);
    if (dash.error || viewers.error || edits.error) return { dashboards: [], error: "External dashboards couldn't be loaded." };
    return {
      error: "",
      dashboards: (dash.data || []).map((d) => ({
        id: d.id, token: d.token, kind: d.kind, title: d.title, audience: d.audience, companies: d.companies, active: d.active, updatedBy: d.updated_by, updatedAt: d.updated_at,
        viewers: (viewers.data || []).filter((v) => v.dashboard_id === d.id).map((v) => v.email),
        edits: (edits.data || []).filter((e) => e.dashboard_id === d.id).slice(0, 8)
          .map((e) => ({ email: e.viewer_email, company: e.company, field: e.field, before: e.old_value, after: e.new_value, at: e.created_at })),
      })),
    };
  });

/** Create or update a dashboard's title, audience, companies, on/off switch and allowed viewers. */
export const saveExternalDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d) => z.object({
    id: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(120),
    audience: z.string().trim().max(120),
    active: z.boolean(),
    companies: z.array(z.string().trim().min(1).max(200)).max(300),
    viewers: z.array(z.string().trim().max(200)).max(100),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const { teamMemberFor } = await import("@/lib/user-ownership");
    const by = teamMemberFor(context.teamEmail)?.displayName || context.teamEmail;
    const viewers = [...new Set(data.viewers.map(normalizeViewerEmail).filter(Boolean))];
    const bad = viewers.find((v) => !isViewerEmail(v));
    if (bad) return { ok: false, error: `"${bad}" isn't a dell.com address.` };
    const fields = { title: data.title, audience: data.audience, active: data.active, companies: [...new Set(data.companies.map(portCoKey))], updated_by: by, updated_at: new Date().toISOString() };
    let id = data.id;
    if (id) {
      const { data: updated, error } = await context.supabase.from("external_dashboards").update(fields).eq("id", id).select("id");
      if (error || !updated?.length) return { ok: false, error: "The dashboard couldn't be saved." };
    } else {
      const { data: created, error } = await context.supabase.from("external_dashboards")
        .insert({ ...fields, kind: "octo-workstreams", editable_fields: [OCTO_FIELD, OCTO_NOTES_FIELD], created_by: by }).select("id").single();
      if (error || !created) return { ok: false, error: "The dashboard couldn't be created." };
      id = created.id;
    }
    const current = await context.supabase.from("external_dashboard_viewers").select("email").eq("dashboard_id", id);
    if (current.error) return { ok: false, error: "Saved, but the viewer list couldn't be updated. Save again to finish." };
    const have = new Set((current.data || []).map((v) => v.email));
    const remove = [...have].filter((v) => !viewers.includes(v));
    const add = viewers.filter((v) => !have.has(v));
    if (remove.length) {
      const { error } = await context.supabase.from("external_dashboard_viewers").delete().eq("dashboard_id", id).in("email", remove);
      if (error) return { ok: false, error: "Saved, but the viewer list couldn't be updated. Save again to finish." };
    }
    if (add.length) {
      const { error } = await context.supabase.from("external_dashboard_viewers").insert(add.map((email) => ({ dashboard_id: id!, email, added_by: by })));
      if (error) return { ok: false, error: "Saved, but the viewer list couldn't be updated. Save again to finish." };
    }
    return { ok: true, id };
  });
