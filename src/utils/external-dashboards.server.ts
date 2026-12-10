/**
 * External dashboards, server side. Outside viewers have no table access at all: every read and
 * write for them goes through here with the privileged client, after the address they typed (or a
 * teammate's signed-in session) has been checked against that one dashboard's viewer list.
 */
import { getRequest } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildOctoView, callerCandidates, canOpenDashboard, normalizeViewerEmail, type ExternalCaller, type ExternalCompany } from "@/lib/external-dashboard";
import { allowedTeamEmail } from "@/lib/team-access";
import { OCTO_FIELD, OCTO_NOTES_FIELD } from "@/lib/dell-octo";

export interface ExternalDashboardRow {
  id: string; token: string; kind: string; title: string; audience: string; companies: string[];
  editable_fields: string[]; show_notes: boolean; active: boolean;
}

const COLUMNS = "id, token, kind, title, audience, companies, editable_fields, show_notes, active";

/** The dashboard behind a private link plus its allowed viewers; null when the link is unknown. */
export async function dashboardByToken(token: string): Promise<{ dashboard: ExternalDashboardRow; viewers: string[] } | null> {
  const { data, error } = await supabaseAdmin.from("external_dashboards").select(COLUMNS).eq("token", token).maybeSingle();
  if (error) throw new Error("The dashboard couldn't be loaded.");
  if (!data) return null;
  const viewers = await supabaseAdmin.from("external_dashboard_viewers").select("email").eq("dashboard_id", data.id).limit(500);
  if (viewers.error) throw new Error("The dashboard couldn't be loaded.");
  return { dashboard: data, viewers: (viewers.data || []).map((v) => normalizeViewerEmail(v.email)) };
}

/** The signed-in, email-confirmed person behind this request, if any (teammates previewing or managing). */
async function sessionCaller(): Promise<ExternalCaller | null> {
  const header = getRequest().headers.get("authorization") || "";
  const jwt = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (jwt.split(".").length !== 3) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(jwt);
  const email = normalizeViewerEmail(data.user?.email);
  if (error || !email || !data.user?.email_confirmed_at) return null;
  return { email, teamEmail: allowedTeamEmail(email) };
}

/**
 * The dashboard this request may open and who it is opened as, or null (unknown link, switched
 * off, or not on its list). A typed address is only ever an outside viewer, never the team.
 */
export async function dashboardForRequest(token: string, typedEmail: string | undefined) {
  const found = await dashboardByToken(token);
  if (!found) return null;
  const caller = callerCandidates(await sessionCaller(), typedEmail)
    .find((c) => canOpenDashboard({ email: c.email, isTeam: !!c.teamEmail, active: found.dashboard.active, viewers: found.viewers }));
  return caller ? { ...found, caller } : null;
}

/** The OCTO dashboard's companies, built from the same reads as Dell Leverage and then whitelisted. */
export async function readOctoView(dashboard: ExternalDashboardRow): Promise<ExternalCompany[]> {
  const { readWorkstreams, readProfiles } = await import("./portco-store.server");
  const { buildContacts, buildPortfolioCompanies } = await import("./sheets.server");
  const { dellRowsFrom } = await import("@/lib/dell-leverage");
  const { portCoKey } = await import("@/lib/portco-canonical");
  const [workstreams, contacts, companies, profiles] = await Promise.all([
    readWorkstreams(),
    buildContacts().catch((e) => { console.error("[external-dashboard] contacts read failed", e); return null; }),
    buildPortfolioCompanies().catch(() => []),
    readProfiles(),
  ]);
  const nameById = new Map(companies.filter((c) => c.urid).map((c) => [c.urid, c.name]));
  const octo = new Map(profiles.map((p) => [portCoKey(nameById.get(p.urid) || p.company), { status: (p.fields[OCTO_FIELD] || "").trim(), notes: (p.fields[OCTO_NOTES_FIELD] || "").trim() }]));
  const sites = new Map(companies.map((c) => [portCoKey(c.name || ""), c.website || ""]));
  return buildOctoView(dellRowsFrom(workstreams, { contacts }), {
    companies: dashboard.companies,
    showNotes: dashboard.show_notes,
    websiteOf: (company) => sites.get(portCoKey(company)) || "",
    octoOf: (company) => octo.get(portCoKey(company)) ?? { status: "", notes: "" },
  });
}

export async function recordViewerEdit(edit: { dashboardId: string; email: string; company: string; field: string; before: string; after: string }) {
  const { error } = await supabaseAdmin.from("external_dashboard_edits").insert({
    dashboard_id: edit.dashboardId, viewer_email: edit.email, company: edit.company, field: edit.field, old_value: edit.before, new_value: edit.after,
  });
  if (error) console.error("[external-dashboard] edit log failed", error.message);
}
