import { domainCategory, type PortfolioCompany } from "./types";
import { findPortco, type PortcoListEntry } from "./portco-list";
import { applyProfileOverrides } from "./portco-list-view";
import { isExitedSignalCompany, signalCompaniesWithProfiles } from "./signal-company";

/**
 * Strictly whitelisted PortCo record for DTC Landscapes.
 * Public fields plus `priority` (raw "DTC Priority", stored editor-only in
 * DTC Landscapes and never shown publicly). All other internal CRM fields
 * (ownership, investment, workstreams, notes, stakeholders, contacts) are
 * excluded.
 */
export interface LandscapesCompanyPayload {
  crm_urid: string;
  slug: string;
  name: string;
  website: string | null;
  summary: string | null;
  hq: string | null;
  focus_area: string | null;
  domain: string;
  is_active: boolean;
  priority: string | null;
}

export type LandscapesSummarySource = "portco_list" | "crm" | "none";

export interface LandscapesPreviewRow extends LandscapesCompanyPayload {
  summary_source: LandscapesSummarySource;
}

export interface LandscapesSyncPayload {
  generated_at: string;
  active_count: number;
  exited_count: number;
  companies: LandscapesCompanyPayload[];
}

export interface LandscapesProfileInput {
  urid: string;
  company: string;
  fields: Record<string, string>;
}

/** Deterministic URL slug matching DTC Landscapes conventions (e.g. "VAST Data" -> "vast-data"). */
export function slugifyLandscapesCompany(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeWebsiteUrl(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function cleanText(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? "").replace(/\s+/g, " ").trim();
  return trimmed ? trimmed : null;
}

function extractDtcPriority(company: Pick<PortfolioCompany, "asanaFields" | "profileOverrides">): string | null {
  const fields = applyProfileOverrides(company.asanaFields, company.profileOverrides) ?? {};
  let raw: string | undefined;
  for (const [key, value] of Object.entries(fields)) {
    if (key.trim().toLowerCase() === "dtc priority") raw = value;
  }
  return cleanText(raw);
}

/**
 * Build sanitized preview rows from CRM Portfolio Companies, PortCo Profiles
 * (for authoritative Exited status), and the approved Drive PortCo List.
 */
export function buildLandscapesPreviewRows(
  companies: ReadonlyArray<Pick<PortfolioCompany, "id" | "urid" | "name" | "website" | "description" | "location" | "sector" | "domain" | "asanaFields" | "profileOverrides">>,
  profiles: ReadonlyArray<LandscapesProfileInput>,
  portcoList: ReadonlyArray<PortcoListEntry>,
): LandscapesPreviewRow[] {
  const withProfiles = signalCompaniesWithProfiles([...companies], [...profiles]);
  const seenKey = new Set<string>();
  const rows: LandscapesPreviewRow[] = [];

  for (const company of withProfiles) {
    const name = company.name.trim();
    if (!name) continue;
    const slug = slugifyLandscapesCompany(name);
    if (!slug) continue;

    const crmUrid = (company.urid || company.id || slug).trim();
    const dedupeKey = crmUrid.toLowerCase() || slug;
    if (seenKey.has(dedupeKey) || seenKey.has(`slug:${slug}`)) continue;
    seenKey.add(dedupeKey);
    seenKey.add(`slug:${slug}`);

    const approved = findPortco([...portcoList], name);
    const approvedSummary = cleanText(approved?.summary);
    const crmSummary = cleanText(company.description);
    const summary = approvedSummary ?? crmSummary;
    const summary_source: LandscapesSummarySource = approvedSummary
      ? "portco_list"
      : crmSummary
        ? "crm"
        : "none";

    const website = normalizeWebsiteUrl(company.website) ?? normalizeWebsiteUrl(approved?.website);
    const is_active = !isExitedSignalCompany(company);
    const priority = extractDtcPriority(company);

    rows.push({
      crm_urid: crmUrid,
      slug,
      name,
      website,
      summary,
      hq: cleanText(company.location),
      focus_area: cleanText(company.sector),
      domain: domainCategory(company.domain),
      is_active,
      priority,
      summary_source,
    });
  }

  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Strip preview-only metadata and return the strict external JSON payload. */
export function buildLandscapesSyncPayload(
  rows: ReadonlyArray<LandscapesPreviewRow>,
  generatedAt = new Date().toISOString(),
): LandscapesSyncPayload {
  const companies: LandscapesCompanyPayload[] = rows.map((row) => ({
    crm_urid: row.crm_urid,
    slug: row.slug,
    name: row.name,
    website: row.website,
    summary: row.summary,
    hq: row.hq,
    focus_area: row.focus_area,
    domain: row.domain,
    is_active: row.is_active,
    priority: row.priority,
  }));

  const active_count = companies.filter((c) => c.is_active).length;
  return {
    generated_at: generatedAt,
    active_count,
    exited_count: companies.length - active_count,
    companies,
  };
}

/** Profile fields whose edits affect the Landscapes payload (active/exited status or priority). */
export function isLandscapesRelevantProfileField(field: string): boolean {
  const key = field.trim().toLowerCase();
  return key === "dtc priority" || key === "company stage";
}

export const LANDSCAPES_FEED_URL = "https://crm.dt-capital.net/api/public/landscapes-portfolio";

export const LANDSCAPES_PHASE2_PROMPT = `Connect DTC Landscapes to the live DTC CRM sanitized PortCo feed and upgrade the database for multi-landscape placements:

1. Database migration:
   - Add columns to public.companies: crm_urid TEXT UNIQUE, domain TEXT, is_active BOOLEAN NOT NULL DEFAULT true, synced_at TIMESTAMPTZ.
   - Create public.landscape_placements (id UUID PK, company_slug TEXT REFERENCES public.companies(slug) ON DELETE CASCADE, landscape_slug TEXT NOT NULL, category_slug TEXT REFERENCES public.categories(slug) ON DELETE SET NULL, subgroup TEXT, custom_angle TEXT, differentiators JSONB, competitors JSONB, created_at TIMESTAMPTZ DEFAULT now(), UNIQUE(company_slug, landscape_slug, category_slug)).
   - Backfill existing company placements into landscape_placements so companies like Auditoria no longer need duplicate "neo-" prefixed company rows.

2. Receiver & Pull Sync (server route /api/public/sync-portcos):
   - Authenticate POST requests with Bearer token matching LANDSCAPES_SYNC_SECRET.
   - Upsert incoming sanitized companies by crm_urid (falling back to slug), updating name, website, summary, hq, focus_area, domain, is_active, and synced_at without overwriting landscape_placements.
   - Also support pulling fresh data from ${LANDSCAPES_FEED_URL} with the same Bearer token.

3. Dynamic Portfolio & Exited Suppression:
   - Replace hardcoded BUCKETS slug arrays in src/routes/landscape.dtc-portfolio.tsx with a live query of active companies (is_active = true) grouped by domain.
   - Filter all public landscape views to show only companies where is_active = true.

4. Landscape Builder & AI Positioning:
   - Add a team-protected curation view to create new landscapes/categories, place active CRM companies into categories, and draft 3 category-specific differentiators + 3-4 competitors using the existing Gemini AI gateway for review before saving.`;