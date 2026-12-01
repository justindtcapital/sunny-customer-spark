import { z } from "zod";

export type LandscapeSource = "event" | "campaign";

/** An existing registration link is optional, but must be a complete HTTPS URL when supplied. */
export function isValidLandscapeLumaUrl(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export interface LandscapeStatusEntry {
  id: string;
  slug: string;
  status: string;
  url: string;
  luma_url?: string | null;
}

export interface LandscapePurposeDraft {
  purpose: string;
  approach: string;
  intention: string;
}

export interface LandscapeCategoryDraft {
  name: string;
  description: string;
  row: number;
  column: number;
  span: number;
  companies: string[];
}

export interface LandscapePortcoOption {
  name: string;
  urid: string;
  domain: string;
  sector: string;
  summary: string;
}

export interface LandscapePortcoSuggestion {
  name: string;
  reason: string;
  suggestedCategory?: string;
}

export interface LumaEventInput {
  name: string;
  start_at: string;
  end_at: string;
  timezone: string;
  locationType: "venue" | "online";
  location: string;
  description: string;
  visibility: "public" | "private";
  cover_url?: string;
}

export interface EventLandscapePayload {
  source: LandscapeSource;
  id: string;
  name: string;
  purpose: string;
  approach: string;
  intention: string;
  start?: string;
  end?: string;
  location?: string;
  luma_url?: string;
  sectors: string[];
  portcos: string[];
  attendee_emails: string[];
  categories?: LandscapeCategoryDraft[];
}

export const COMMON_TIMEZONES = [
  "America/Chicago",
  "America/New_York",
  "America/Los_Angeles",
  "America/Denver",
  "America/Phoenix",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Tel_Aviv",
  "Asia/Singapore",
  "Asia/Tokyo",
  "UTC",
] as const;

/** Split an ID list into chunks of at most `max` (200 for DTC Landscapes query limit). */
export function chunkIds(ids: ReadonlyArray<string>, max = 200): string[][] {
  const clean = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const size = Math.max(1, Math.trunc(max));
  const out: string[][] = [];
  for (let i = 0; i < clean.length; i += size) out.push(clean.slice(i, i + size));
  return out;
}

/** Extract trimmed, lowercased, unique valid email addresses from raw cell strings. */
export function normalizeEmailList(rawValues: ReadonlyArray<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const part of raw.split(/[,;\s]+/)) {
      const email = part.trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) continue;
      seen.add(email);
      out.push(email);
    }
  }
  return out;
}

/** Case-insensitive network/attendee access check for POST /api/public/network-check. */
export function isEmailAllowedForNetworkCheck(
  email: string,
  pools: ReadonlyArray<ReadonlyArray<string | undefined | null>>,
): boolean {
  const needle = email.trim().toLowerCase();
  if (!needle || !needle.includes("@")) return false;
  for (const pool of pools) {
    for (const raw of pool) {
      if (!raw) continue;
      for (const part of raw.split(/[,;\s]+/)) {
        if (part.trim().toLowerCase() === needle) return true;
      }
    }
  }
  return false;
}

/** Build a Markdown Luma description from purpose, intention, and approach. */
export function buildLumaDescription(draft: LandscapePurposeDraft): string {
  const sections: string[] = [];
  if (draft.purpose.trim()) sections.push(draft.purpose.trim());
  if (draft.intention.trim()) sections.push(`### Goal\n${draft.intention.trim()}`);
  if (draft.approach.trim()) sections.push(`### Approach\n${draft.approach.trim()}`);
  return sections.join("\n\n");
}

/** Detect whether a location string looks like an online meeting URL. */
export function isOnlineMeetingUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/** Build the request body for POST https://public-api.luma.com/v1/event/create. */
export function buildLumaCreateBody(input: LumaEventInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: input.name.trim(),
    start_at: input.start_at.trim(),
    timezone: input.timezone.trim() || "America/Chicago",
    visibility: input.visibility,
  };
  if (input.end_at.trim()) body["end_at"] = input.end_at.trim();
  if (input.description.trim()) body["description_md"] = input.description.trim();
  if (input.cover_url?.trim()) body["cover_url"] = input.cover_url.trim();

  const loc = input.location.trim();
  if (loc) {
    if (input.locationType === "online" || isOnlineMeetingUrl(loc)) {
      body["meeting_url"] = loc;
    } else {
      body["geo_address_json"] = { type: "manual", address: loc };
    }
  }
  return body;
}

/** Convert YYYY-MM-DD (or ISO) dates into default datetime-local values (YYYY-MM-DDTHH:MM). */
export function defaultLocalDateRange(startDate?: string, endDate?: string): { startLocal: string; endLocal: string } {
  const today = new Date();
  const fallbackDate = today.toISOString().slice(0, 10);
  const parseDay = (v?: string) => {
    const s = (v || "").trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    return "";
  };
  const s = parseDay(startDate);
  const e = parseDay(endDate);
  if (s.includes("T")) {
    return { startLocal: s, endLocal: e.includes("T") ? e : `${s.slice(0, 10)}T20:00` };
  }
  const startDay = s || fallbackDate;
  const endDay = e && !e.includes("T") && e >= startDay ? e : startDay;
  return {
    startLocal: `${startDay}T17:00`,
    endLocal: `${endDay}T20:00`,
  };
}

/** Convert a datetime-local string ("YYYY-MM-DDTHH:MM") in an IANA timezone to UTC ISO-8601. */
export function localDateTimeToIso(localValue: string, timezone: string): string {
  const trimmed = localValue.trim();
  if (!trimmed) return "";
  if (/(Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!m) return "";
  const [, y, mo, da, h, mi, se = "00"] = m;
  const wallUtc = Date.UTC(Number(y), Number(mo) - 1, Number(da), Number(h), Number(mi), Number(se));
  try {
    // Compute the offset of `timezone` at `wallUtc` via Intl.DateTimeFormat.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(wallUtc));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const tzWallUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    const offsetMs = tzWallUtc - wallUtc;
    return new Date(wallUtc - offsetMs).toISOString();
  } catch {
    return new Date(wallUtc).toISOString();
  }
}

/** Preserve date-only tracker days as midnight UTC, never the browser/server timezone. */
export function landscapeDateToIso(value: string, field: "start" | "end"): string {
  const trimmed = value.trim();
  let candidate = trimmed;
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    candidate += "T00:00:00Z";
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(candidate)) {
    // Legacy timezone-free ISO values are also encoded deterministically as UTC.
    candidate += "Z";
  }
  if (!z.string().datetime({ offset: true }).safeParse(candidate).success) {
    throw new Error(`The ${field === "start" ? "start" : "end"} date is invalid. Check the event or campaign date before creating the landscape.`);
  }
  return new Date(candidate).toISOString();
}

/** Build the POST JSON body for DTC Landscapes /api/public/event-landscape. */
export function buildEventLandscapePayload(input: {
  source: LandscapeSource;
  id: string;
  name: string;
  purpose: string;
  approach: string;
  intention: string;
  start?: string;
  end?: string;
  location?: string;
  luma_url?: string;
  sectors: ReadonlyArray<string>;
  portcos: ReadonlyArray<string>;
  attendee_emails: ReadonlyArray<string>;
  categories?: ReadonlyArray<LandscapeCategoryDraft>;
}): EventLandscapePayload {
  const payload: EventLandscapePayload = {
    source: input.source,
    id: input.id.trim(),
    name: input.name.trim(),
    purpose: input.purpose.trim(),
    approach: input.approach.trim(),
    intention: input.intention.trim(),
    sectors: [...new Set(input.sectors.map((s) => s.trim()).filter(Boolean))],
    portcos: [...new Set(input.portcos.map((p) => p.trim()).filter(Boolean))],
    attendee_emails: normalizeEmailList(input.attendee_emails),
  };
  if (input.start?.trim()) payload.start = landscapeDateToIso(input.start, "start");
  if (input.end?.trim()) payload.end = landscapeDateToIso(input.end, "end");
  if (input.location?.trim()) payload.location = input.location.trim();
  if (input.luma_url?.trim()) payload.luma_url = input.luma_url.trim();
  const cats = (input.categories ?? [])
    .map((c) => ({
      name: c.name.trim(),
      description: c.description.trim(),
      row: Math.max(1, Math.trunc(c.row || 1)),
      column: Math.max(1, Math.trunc(c.column || 1)),
      span: Math.max(1, Math.trunc(c.span || 1)),
      companies: [...new Set(c.companies.map((co) => co.trim()).filter(Boolean))],
    }))
    .filter((c) => c.name && c.companies.length > 0);
  if (cats.length > 0) payload.categories = packLandscapeGrid(cats);
  return payload;
}

/** Merge portfolio company lists preserving first-seen casing and order without duplicates. */
export function mergeUniquePortcos(
  base: ReadonlyArray<string>,
  additions: ReadonlyArray<string> = [],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...base, ...additions]) {
    const name = raw.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * Validate AI-suggested PortCos strictly against the active (non-exited) portfolio catalog,
 * excluding already-selected companies and normalizing suggested category names.
 */
export function sanitizePortcoSuggestions(
  raw: ReadonlyArray<{ name?: string; reason?: string; suggestedCategory?: string }>,
  activeCatalog: ReadonlyArray<Pick<LandscapePortcoOption, "name">>,
  alreadySelected: ReadonlyArray<string>,
  categoryNames: ReadonlyArray<string> = [],
  limit = 10,
): LandscapePortcoSuggestion[] {
  const activeByLower = new Map<string, string>();
  for (const item of activeCatalog) {
    const name = item.name.trim();
    if (name) activeByLower.set(name.toLowerCase(), name);
  }
  const selectedLower = new Set(alreadySelected.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const categoryByLower = new Map<string, string>();
  for (const cat of categoryNames) {
    const clean = cat.trim();
    if (clean) categoryByLower.set(clean.toLowerCase(), clean);
  }

  const seen = new Set<string>();
  const out: LandscapePortcoSuggestion[] = [];
  for (const item of raw) {
    const canonical = activeByLower.get((item.name ?? "").trim().toLowerCase());
    if (!canonical) continue;
    const key = canonical.toLowerCase();
    if (selectedLower.has(key) || seen.has(key)) continue;
    const reason = (item.reason ?? "").replace(/\s+/g, " ").trim();
    if (!reason) continue;
    seen.add(key);
    const matchedCategory = item.suggestedCategory
      ? categoryByLower.get(item.suggestedCategory.trim().toLowerCase())
      : undefined;
    const entry: LandscapePortcoSuggestion = { name: canonical, reason };
    if (matchedCategory) entry.suggestedCategory = matchedCategory;
    out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

/** Add a company to a named drafted category (case-insensitive match, deduped). */
export function addPortcoToCategory(
  categories: ReadonlyArray<LandscapeCategoryDraft>,
  company: string,
  categoryName: string,
): LandscapeCategoryDraft[] {
  const cleanCo = company.trim();
  const targetCat = categoryName.trim().toLowerCase();
  if (!cleanCo || !targetCat) return [...categories];
  return categories.map((cat) => {
    if (cat.name.trim().toLowerCase() !== targetCat) return cat;
    if (cat.companies.some((c) => c.trim().toLowerCase() === cleanCo.toLowerCase())) return cat;
    return { ...cat, companies: [...cat.companies, cleanCo] };
  });
}

/** Remove a company from all drafted categories (keeping categories intact). */
export function removePortcoFromCategories(
  categories: ReadonlyArray<LandscapeCategoryDraft>,
  company: string,
): LandscapeCategoryDraft[] {
  const needle = company.trim().toLowerCase();
  if (!needle) return [...categories];
  return categories.map((cat) => ({
    ...cat,
    companies: cat.companies.filter((c) => c.trim().toLowerCase() !== needle),
  }));
}
/** DTC Landscapes uses a 3-column grid: column 1..3, span 1..3, column + span <= 4, no overlaps. */
export const LANDSCAPE_GRID_COLUMNS = 3;

/**
 * Keep valid layouts as-is; otherwise re-pack categories row by row (in their
 * original row/column order) so nothing extends past column 3 or overlaps.
 */
export function packLandscapeGrid<T extends { row: number; column: number; span: number }>(
  cats: ReadonlyArray<T>,
): T[] {
  const max = LANDSCAPE_GRID_COLUMNS;
  const valid = (() => {
    const used = new Set<string>();
    for (const c of cats) {
      if (c.row < 1 || c.column < 1 || c.span < 1 || c.column + c.span > max + 1) return false;
      for (let x = c.column; x < c.column + c.span; x++) {
        const k = `${c.row}:${x}`;
        if (used.has(k)) return false;
        used.add(k);
      }
    }
    return true;
  })();
  if (valid) return cats.map((c) => ({ ...c }));
  const ordered = [...cats].sort((a, b) => a.row - b.row || a.column - b.column);
  const out: T[] = [];
  let row = 1;
  let col = 1;
  for (const c of ordered) {
    const span = Math.max(1, Math.min(max, Math.trunc(c.span) || 1));
    if (col + span > max + 1) {
      row += 1;
      col = 1;
    }
    out.push({ ...c, row, column: col, span });
    col += span;
  }
  return out;
}
