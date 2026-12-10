/**
 * External dashboards: pure, browser-safe rules for what an outside viewer may see and change.
 * Everything a viewer receives is built here from an explicit whitelist, so DTC status, priorities,
 * owners, asks, internal notes and unselected companies never reach their page.
 */
import { DELL_MOTIONS, PIPELINE_STAGES, sanitizeDellNote, workstreamsOf, type BoardCompany, type DellMotion, type DellRow, type DellStage } from "./dell-leverage";
import { portCoKey } from "./portco-canonical";
import { OCTO_FIELD, OCTO_NOTES_FIELD, OCTO_OPTIONS } from "./dell-octo";

export const EXTERNAL_BRAND = "DTC Venture Pulse";
export const OCTO_KIND = "octo-workstreams";
export const OCTO_NOTES_MAX = 1500;
/** Device key prefix remembering the work email a viewer typed for one private link. */
export const EXTERNAL_VIEWER_KEY = "vp-external-viewer:";

/** Every word the viewer page shows around the data; a test keeps the company name "Dell" out of it. */
export const EXTERNAL_LABELS = {
  signInTitle: "Sign in to continue",
  signInHelp: "Enter your work email to open this dashboard.",
  email: "Work email",
  enter: "Continue",
  refused: "That address doesn't have access to this dashboard. Check the spelling and try again.",
  unavailable: "This dashboard is not available for this account.",
  signOut: "Sign out",
  workstream: "Workstream",
  sellIn: "Sell-In status",
  sellWith: "Sell-With status",
  stakeholders: "Stakeholders",
  notes: "Notes",
  company: "Company",
  boardTitle: "Companies by status",
  boardHelp: "Split ring = both · number = workstreams at that status",
  listTitle: "Workstreams",
  standing: "Where it stands",
  octoColumn: "OCTO status & notes",
  noMatches: "No workstreams match this selection.",
  noStakeholders: "None named yet",
  clear: "Clear",
  octoStatus: "OCTO status",
  octoNotes: "OCTO notes",
  notSet: "Not set",
  noCompanies: "No companies have been added to this dashboard yet.",
  conflict: "This was changed by someone else. The latest value is shown; please try again.",
} as const;

/** The only profile fields a viewer of the OCTO dashboard can ever change. */
export const VIEWER_EDITABLE_FIELDS: readonly string[] = [OCTO_FIELD, OCTO_NOTES_FIELD];

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const VIEWER_EMAIL = /^[a-z0-9._%+-]+@dell\.com$/;

export const normalizeViewerEmail = (raw: string | null | undefined) => (raw || "").trim().toLowerCase();
/** Outside viewers must use an exact dell.com address (no look-alike or sub-domains). */
export const isViewerEmail = (email: string) => VIEWER_EMAIL.test(normalizeViewerEmail(email));

/** Who may open a dashboard: the team always (to preview and manage); otherwise only a listed viewer while it is on. */
export function canOpenDashboard(input: { email: string; isTeam: boolean; active: boolean; viewers: readonly string[] }): boolean {
  if (input.isTeam) return true;
  const email = normalizeViewerEmail(input.email);
  return input.active && isViewerEmail(email) && input.viewers.map(normalizeViewerEmail).includes(email);
}

export interface ExternalCaller { email: string; teamEmail: string | null }
/**
 * Who a request may be: the signed-in person first (the only way to be treated as the team),
 * then the address typed on the entry form, which is only ever an outside viewer.
 */
export function callerCandidates(session: ExternalCaller | null, typed: string | null | undefined): ExternalCaller[] {
  const typedEmail = normalizeViewerEmail(typed);
  return [...(session ? [session] : []), ...(typedEmail ? [{ email: typedEmail, teamEmail: null }] : [])];
}

export interface ExternalStakeholder { name: string; title: string }
export interface ExternalWorkstream {
  id: string;
  name: string;
  motions: Array<{ motion: DellMotion; statuses: string[]; stage: DellStage }>;
  stakeholders: ExternalStakeholder[];
  /** Dell-facing note lines (empty when the dashboard hides notes). */
  notes: string[];
}
export interface ExternalCompany {
  key: string;
  company: string;
  website: string;
  /** The saved OCTO status exactly as stored (may be a retired value). */
  octoStatus: string;
  octoNotes: string;
  workstreams: ExternalWorkstream[];
}

/** A saved Dell-facing note → safe lines: each line re-checked for internal terms, bullets stripped. */
export function externalNoteLines(text: string): string[] {
  return (text || "").split(/\n+/).map((l) => sanitizeDellNote(l.replace(/^\s*[-*\u2022]\s*/, ""))).filter(Boolean);
}

/**
 * Dell workstream rows → the OCTO dashboard: only the selected companies, only open work
 * (Completed and No Success hidden), and only the whitelisted fields of each workstream.
 */
export function buildOctoView(rows: DellRow[], opts: {
  companies: readonly string[];
  showNotes: boolean;
  websiteOf?: (company: string) => string;
  octoOf?: (company: string) => { status: string; notes: string };
}): ExternalCompany[] {
  const selected = new Set(opts.companies.map(portCoKey));
  const open = rows.filter((r) => !r.completed && !r.noSuccess && selected.has(portCoKey(r.company)));
  const names = [...new Set(open.map((r) => r.company))].sort((a, b) => a.localeCompare(b));
  return names.map((company) => {
    const octo = opts.octoOf?.(company) ?? { status: "", notes: "" };
    return {
      key: portCoKey(company),
      company,
      website: opts.websiteOf?.(company) || "",
      octoStatus: octo.status,
      octoNotes: octo.notes,
      workstreams: workstreamsOf(open.filter((r) => r.company === company)).map((w) => ({
        id: w.workstreamId,
        name: w.name,
        motions: w.motions.map((m) => ({ motion: m.motion, statuses: [...m.statuses], stage: m.stage })),
        stakeholders: w.stakeholders.map((s) => ({ name: s.name, title: s.title || "" })),
        notes: opts.showNotes ? externalNoteLines(w.engagementNotes) : [],
      })),
    };
  });
}

/** The viewer's status board: per status, the dashboard's companies with a workstream there (A–Z) and the motions they hold. */
export function externalStageBoard(companies: ExternalCompany[]): Array<{ stage: DellStage; companies: BoardCompany[]; workstreams: number }> {
  return PIPELINE_STAGES.map((stage) => {
    const list: BoardCompany[] = [];
    for (const c of companies) {
      const here = c.workstreams.filter((w) => w.motions.some((m) => m.stage === stage));
      if (!here.length) continue;
      list.push({ company: c.company, motions: DELL_MOTIONS.filter((mo) => here.some((w) => w.motions.some((m) => m.motion === mo && m.stage === stage))), workstreams: here.length });
    }
    list.sort((a, b) => a.company.localeCompare(b.company));
    return { stage, companies: list, workstreams: list.reduce((n, c) => n + c.workstreams, 0) };
  });
}

/** Narrow the viewer's list to a clicked status or company; companies left with no workstreams drop out. */
export function filterExternalCompanies(companies: ExternalCompany[], f: { stage: DellStage | null; company: string | null }): ExternalCompany[] {
  return companies
    .filter((c) => !f.company || c.company === f.company)
    .map((c) => f.stage ? { ...c, workstreams: c.workstreams.filter((w) => w.motions.some((m) => m.stage === f.stage)) } : c)
    .filter((c) => c.workstreams.length);
}

/** Companies the team can put on a dashboard: those with open Dell workstreams, A–Z. */
export function selectableCompanies(rows: DellRow[]): string[] {
  return [...new Set(rows.filter((r) => !r.completed && !r.noSuccess).map((r) => r.company))].sort((a, b) => a.localeCompare(b));
}

/**
 * Check one viewer edit before anything is written: the field must be editable on this dashboard
 * and on the code whitelist, the company must be on the dashboard, and the value must be allowed.
 */
export function validateViewerEdit(input: { field: string; value: string; company: string; editableFields: readonly string[]; companies: readonly string[] }):
  { ok: true; value: string } | { ok: false; error: string } {
  if (!VIEWER_EDITABLE_FIELDS.includes(input.field) || !input.editableFields.includes(input.field)) return { ok: false, error: "That field can't be edited here." };
  if (!input.companies.map(portCoKey).includes(portCoKey(input.company))) return { ok: false, error: "That company isn't on this dashboard." };
  const value = (input.value || "").replace(/\s+/g, " ").trim();
  if (input.field === OCTO_FIELD) {
    if (value && !(OCTO_OPTIONS as readonly string[]).includes(value)) return { ok: false, error: "That isn't one of the status choices." };
    return { ok: true, value };
  }
  if (value.length > OCTO_NOTES_MAX) return { ok: false, error: `Notes can be up to ${OCTO_NOTES_MAX} characters.` };
  return { ok: true, value };
}
