// Event Planner — pure helpers (no I/O). Shared by server and UI; unit-tested.

export type PlannerStatus = "Confirmed" | "Potential" | "Declined";
export const PLANNER_STATUSES: PlannerStatus[] = ["Confirmed", "Potential", "Declined"];

export interface PlannerEvent {
  urid: string;
  name: string;
  /** YYYY-MM-DD ("" when unknown). */
  start: string;
  /** YYYY-MM-DD; equals start for one-day events. */
  end: string;
  location: string;
  category: string;
  subcategory: string;
  status: PlannerStatus;
  sectors: string[];
  portcos: string[];
  partners: string[];
  owner: string;
  format: string;
  website: string;
  lumaUrl: string;
  landscapeUrl?: string;
  /** Where the record came from: Tracker, Asana, CSV, Link, Manual. */
  source: string;
  sourceRef: string;
  asanaGid: string;
  networkCount: number;
  /** Planned audience size; optional for older records that predate target tracking. */
  targetAttendees?: number;
  notes: string;
  actionsNeeded: string;
  eventContact: string;
  createdBy: string;
  updated: string;
  /** Raw DTC Status from the tracker: Completed | Confirmed | Considering | Potential | Declined. */
  dtcStatus: string;
}

export interface PlannerAttendee {
  eventUrid: string;
  name: string;
  email: string;
  /** Network | Prospect | Guest */
  kind: string;
  /** Invited | Registered | Attended */
  status: string;
  date: string;
}

export const DTC_STATUSES = ["Completed", "Confirmed", "Considering", "Potential", "Declined"] as const;
export const DEFAULT_DTC_STATUSES = ["Completed", "Confirmed", "Considering", "Potential"] as const;
/** Older DTC Status labels still read from the sheet until rewritten. */
const DTC_STATUS_ALIASES: Record<string, string> = { executed: "Completed", accepted: "Confirmed" };

/** Canonical DTC Status label for a raw value ("" when unknown). */
export function canonicalDtcStatus(raw: string): string {
  const s = (raw || "").trim().toLowerCase();
  return DTC_STATUSES.find((x) => x.toLowerCase() === s) || DTC_STATUS_ALIASES[s] || "";
}

/** Tracker DTC Status, falling back to the planner status for non-tracker rows. */
export function dtcStatusOf(e: Pick<PlannerEvent, "dtcStatus" | "status" | "end" | "start">, today = ""): string {
  const hit = canonicalDtcStatus(e.dtcStatus || "");
  const past = !!today && !!(e.end || e.start) && (e.end || e.start) < today;
  // A Confirmed event whose date has passed counts as Completed everywhere (no sheet write needed).
  if (hit === "Confirmed" && past) return "Completed";
  if (hit) return hit;
  if (e.status === "Declined") return "Declined";
  if (e.status === "Potential") return "Potential";
  return today && (e.end || e.start) && (e.end || e.start) < today ? "Completed" : "Confirmed";
}

/** Planner status implied by a DTC Status (tiles: solid = confirmed, dashed = still being worked). */
export function plannerStatusForDtc(dtc: string): PlannerStatus {
  const s = canonicalDtcStatus(dtc);
  if (s === "Completed" || s === "Confirmed") return "Confirmed";
  if (s === "Declined") return "Declined";
  return "Potential";
}

export const POTENTIAL_ROW = "Potential";

/** Planner row: Potential (or uncategorized) events sit in the bottom Potential row; moving to Considering lifts them into their category row. */
export function placementRow(e: Pick<PlannerEvent, "dtcStatus" | "status" | "end" | "start" | "category">, today = ""): string {
  if (dtcStatusOf(e, today) === "Potential") return POTENTIAL_ROW;
  if (!e.category || e.category === "Unassigned" || e.category === POTENTIAL_ROW) return POTENTIAL_ROW;
  return e.category;
}

/** Tracker rows list one calendar year in order; a month that drops well below the max seen rolls into the next year. */
export function trackerYearFor(month: number, maxMonthSoFar: number, baseYear: number): number {
  return month > 0 && maxMonthSoFar - month >= 6 ? baseYear + 1 : baseYear;
}

// ── Categories (rows) → subcategories (tile colour) ─────────────
export interface PlannerSubcategory {
  name: string;
  /** Token key into the CSS palette (--planner-<key>). */
  color: string;
}
export interface PlannerCategory {
  name: string;
  subcategories: PlannerSubcategory[];
}

export const DTC_LED = "DTC Led Events";
export const PARTNER_LED = "Partner Led Events";
export const BRIEFINGS = "Briefings";
/** Rows that accept extra per-partner categories (Add partner). */
export const PARTNER_ROWS = [PARTNER_LED, BRIEFINGS] as const;

export const PLANNER_CATEGORIES: PlannerCategory[] = [
  { name: DTC_LED, subcategories: [{ name: "DTC Event", color: "purple" }] },
  {
    name: PARTNER_LED,
    // Only "Other" is fixed; every other partner-led category is a Partners-page partner added with "Add partner".
    subcategories: [{ name: "Other", color: "rose" }],
  },
  {
    name: BRIEFINGS,
    // DTC Curated Briefings are DTC-led; every partner briefing category (e.g. Vation) is added with "Add partner".
    subcategories: [
      { name: "DTC Curated Briefings", color: "blue" },
      { name: "Other Briefings", color: "orange" },
    ],
  },
  { name: "Unassigned", subcategories: [{ name: "Unassigned", color: "slate" }] },
];

/** Retired labels → current category, so old rows read correctly before/without the one-time rewrite. */
export const LEGACY_SUBCATEGORIES: Record<string, string> = {
  "dtc event (no partnership)": "DTC Event",
  "dtc event (with partner)": "DTC Event",
  "dtc customer advisory council": "DTC Event",
  "3rd party events": "Other",
  "virtual pitches (sagetap)": "Other Briefings",
  "vation briefs": "Vation Briefings",
};
const LEGACY_CATEGORIES: Record<string, string> = { "dtc partnered events": PARTNER_LED };

/** Extra partner category added from the Partners list (Planner Partners tab). */
export interface PlannerPartnerCategory { partner: string; row: string; color: string }
/** Palette slots for added partners (never reused by the fixed categories). */
export const EXTRA_COLORS = ["teal", "indigo", "emerald", "gold", "coral", "mint", "fuchsia", "cyan", "brick", "olive"];

/** Category name used for a partner in a row (briefings get a suffix so one partner can be in both rows). */
export function partnerSubcategoryName(partner: string, row: string): string {
  return row === BRIEFINGS ? `${partner.trim()} Briefings` : partner.trim();
}

export function plannerCategories(extras: PlannerPartnerCategory[] = []): PlannerCategory[] {
  return PLANNER_CATEGORIES.map((c) => ({
    ...c,
    subcategories: [
      ...c.subcategories.filter((s) => !s.name.startsWith("Other")),
      ...extras.filter((x) => x.row === c.name).map((x) => ({ name: partnerSubcategoryName(x.partner, x.row), color: x.color })),
      ...c.subcategories.filter((s) => s.name.startsWith("Other")),
    ],
  }));
}

/** First palette slot not used by an existing partner category. */
export function nextPartnerColor(extras: PlannerPartnerCategory[]): string {
  const used = new Set(extras.map((x) => x.color));
  return EXTRA_COLORS.find((c) => !used.has(c)) || EXTRA_COLORS[extras.length % EXTRA_COLORS.length];
}

/** Current subcategory name for a stored value (retired labels mapped). */
export function canonicalSubcategory(sub: string): string {
  const t = (sub || "").trim();
  return LEGACY_SUBCATEGORIES[t.toLowerCase()] || t || "Unassigned";
}
export function canonicalCategory(cat: string): string {
  const t = (cat || "").trim();
  return LEGACY_CATEGORIES[t.toLowerCase()] || t;
}

export function subcategoryColor(sub: string, cats: PlannerCategory[] = PLANNER_CATEGORIES): string {
  const k = canonicalSubcategory(sub).toLowerCase();
  for (const c of cats) for (const s of c.subcategories) if (s.name.toLowerCase() === k) return s.color;
  return "slate";
}

/** Row for a subcategory; unknown names (e.g. an added partner) keep the stored row when it is a real one. */
export function categoryOfSubcategory(sub: string, fallback = ""): string {
  const k = canonicalSubcategory(sub).toLowerCase();
  for (const c of PLANNER_CATEGORIES)
    if (c.subcategories.some((s) => s.name.toLowerCase() === k)) return c.name;
  // Added partners in the Briefings row are named "<Partner> Briefings", so their row is knowable from the name alone.
  if (k.endsWith(` ${BRIEFINGS.toLowerCase()}`)) return BRIEFINGS;
  const f = canonicalCategory(fallback);
  return (PARTNER_ROWS as readonly string[]).includes(f) ? f : "Unassigned";
}

// ── Sectors (dot colour) ─────────────────────────────────────────
export const PLANNER_SECTORS = ["Cyber", "Data/AI", "Supply Chain", "Industry", "Multiple"] as const;

export function normalizeSector(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s) return "";
  if (/(cyber|security|sec\b)/.test(s)) return "Cyber";
  if (/(\bai\b|data|ml\b|llm|genai)/.test(s)) return "Data/AI";
  if (/supply|logistic/.test(s)) return "Supply Chain";
  if (/multi/.test(s)) return "Multiple";
  if (/industry|retail|manufactur|finserv|health/.test(s)) return "Industry";
  return raw.trim();
}

export function sectorDotColor(sector: string): string {
  switch (normalizeSector(sector)) {
    case "Cyber":
      return "cyber";
    case "Data/AI":
      return "data";
    case "Supply Chain":
      return "supply";
    case "Industry":
      return "industry";
    default:
      return "other";
  }
}

// ── Tracker mapping (FY tabs → planner) ─────────────────────────
export function mapTrackerStatus(raw: string): PlannerStatus {
  const s = raw.trim().toLowerCase();
  if (s === "executed" || s === "accepted" || s === "confirmed") return "Confirmed";
  if (s === "declined") return "Declined";
  return "Potential";
}

export function mapTrackerCategory(trackerCategory: string, name: string): string {
  const c = trackerCategory.trim().toLowerCase();
  const n = name.toLowerCase();
  if (/sagetap/.test(n)) return "Other Briefings";
  if (/\bvation\b/.test(n)) return "Vation Briefings";
  if (/brief/.test(n)) return "DTC Curated Briefings";
  if (/gbi/.test(n)) return "Other";
  if (/advisory council|\bcac\b/.test(n)) return "DTC Event";
  if (c === "briefing") return "DTC Curated Briefings";
  if (c === "dtc lead" || c === "dinner") return "DTC Event";
  if (c === "dtc sponsored" || c === "practitioner") return "Other";
  if (c === "pay-to-play") return "Other";
  return "Unassigned";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(y: number, m: number, d: number): string {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Parse tracker dates like "1/6-1/8", "2/4", "24-Feb", "3/30-31", "2026-03-04". */
export function parseTrackerDate(raw: string, year: number, monthHint = ""): { start: string; end: string } {
  const s = (raw || "").trim();
  if (!s) {
    const mi = MONTHS.indexOf(monthHint.trim().slice(0, 3).toLowerCase());
    return mi >= 0 ? { start: iso(year, mi + 1, 1), end: iso(year, mi + 1, 1) } : { start: "", end: "" };
  }
  const isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoM) return { start: isoM[0], end: isoM[0] };
  const dm = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})/);
  if (dm) {
    const m = MONTHS.indexOf(dm[2].toLowerCase()) + 1;
    const d = iso(year, m, +dm[1]);
    return { start: d, end: d };
  }
  const range = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?:\s*[-–]\s*(?:(\d{1,2})\/)?(\d{1,2}))?/);
  if (range) {
    const m1 = +range[1];
    const start = iso(year, m1, +range[2]);
    const end = range[4] ? iso(year, range[3] ? +range[3] : m1, +range[4]) || start : start;
    return { start, end: end < start ? start : end };
  }
  return { start: "", end: "" };
}

/** Month name/abbrev → 1-12, or 0. */
function monthNum(v: string): number {
  return MONTHS.indexOf(v.trim().slice(0, 3).toLowerCase()) + 1;
}

/**
 * Read a CSV date cell keeping any explicit year. Year-less dates use defaultYear.
 * Returns { start:"", end:"", error } when the value cannot be read.
 */
export function parseEventDate(raw: string, defaultYear: number): { start: string; end: string; error?: string } {
  const s = (raw || "").trim().replace(/\s+/g, " ");
  if (!s) return { start: "", end: "", error: "No date" };
  const ok = (start: string, end = start) =>
    !start ? { start: "", end: "", error: `Unreadable date "${s}"` }
    : !end || end < start ? { start: "", end: "", error: `End date before start in "${s}"` }
    : { start, end };
  const y4 = (v: string | undefined) => (!v ? defaultYear : +v < 100 ? 2000 + +v : +v);
  let m: RegExpMatchArray | null;
  // 2027-01-15 or 2027-01-15 - 2027-01-17
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{4})-(\d{1,2})-(\d{1,2}))?$/)))
    return ok(iso(+m[1], +m[2], +m[3]), m[4] ? iso(+m[4], +m[5], +m[6]) : undefined);
  // 1/15[/2027] [- [1/]17[/2027]]
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:\s*(?:-|–|to)\s*(?:(\d{1,2})\/)?(\d{1,2})(?:\/(\d{2,4}))?)?$/))) {
    const yEnd = m[6] ? y4(m[6]) : m[3] ? y4(m[3]) : defaultYear;
    const yStart = m[3] ? y4(m[3]) : yEnd;
    const start = iso(yStart, +m[1], +m[2]);
    return ok(start, m[5] ? iso(yEnd, m[4] ? +m[4] : +m[1], +m[5]) : undefined);
  }
  // 15-Jan[-2027] or 15 Jan 2027
  if ((m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})\.?(?:[-\s,]+(\d{2,4}))?$/)) && monthNum(m[2]))
    return ok(iso(y4(m[3]), monthNum(m[2]), +m[1]));
  // Jan 15[-17][, 2027]
  if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2})(?:\s*(?:-|–)\s*(\d{1,2}))?(?:,? (\d{4}))?$/)) && monthNum(m[1])) {
    const y = y4(m[4]);
    return ok(iso(y, monthNum(m[1]), +m[2]), m[3] ? iso(y, monthNum(m[1]), +m[3]) : undefined);
  }
  return { start: "", end: "", error: `Unreadable date "${s}"` };
}

/** Most common explicit 4-digit year in the given cells, else fallback. */
export function dominantYear(cells: string[], fallback: number): number {
  const counts = new Map<number, number>();
  for (const c of cells) for (const y of c.match(/\b(20\d{2})\b/g) || []) counts.set(+y, (counts.get(+y) || 0) + 1);
  let best = fallback, n = 0;
  counts.forEach((v, k) => { if (v > n) { best = k; n = v; } });
  return best;
}

export function isIsoDate(v: string | undefined): boolean {
  return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
}

export function splitList(v: string): string[] {
  return (v || "")
    .split(/[;,|]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

// ── Time windows ─────────────────────────────────────────────────
export type PlannerZoom = "week" | "month" | "year";

function parse(d: string): Date {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd));
}
function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function addDays(d: string, n: number): string {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
}

export interface PlannerColumn {
  key: string;
  label: string;
  start: string;
  end: string;
}
export interface PlannerWindow {
  zoom: PlannerZoom;
  start: string;
  end: string;
  label: string;
  columns: PlannerColumn[];
}

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Monday of the week containing `anchor`. */
export function weekStart(anchor: string): string {
  const d = parse(anchor);
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(anchor, -dow);
}

export function plannerWindow(zoom: PlannerZoom, anchor: string): PlannerWindow {
  const a = parse(anchor);
  const y = a.getUTCFullYear();
  const m = a.getUTCMonth();
  if (zoom === "year") {
    const columns = MONTH_LABELS.map((label, i) => {
      const s = fmt(new Date(Date.UTC(y, i, 1)));
      const e = fmt(new Date(Date.UTC(y, i + 1, 0)));
      return { key: s, label, start: s, end: e };
    });
    return { zoom, start: `${y}-01-01`, end: `${y}-12-31`, label: String(y), columns };
  }
  if (zoom === "month") {
    const start = fmt(new Date(Date.UTC(y, m, 1)));
    const end = fmt(new Date(Date.UTC(y, m + 1, 0)));
    const columns: PlannerColumn[] = [];
    let ws = weekStart(start);
    while (ws <= end) {
      const we = addDays(ws, 6);
      const s = ws < start ? start : ws;
      const e = we > end ? end : we;
      columns.push({ key: s, label: `${+s.slice(8)}–${+e.slice(8)}`, start: s, end: e });
      ws = addDays(ws, 7);
    }
    return { zoom, start, end, label: `${MONTH_LABELS[m]} ${y}`, columns };
  }
  const start = weekStart(anchor);
  const end = addDays(start, 6);
  const columns = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(start, i);
    return { key: d, label: `${DOW[parse(d).getUTCDay()]} ${+d.slice(8)}`, start: d, end: d };
  });
  const sm = MONTH_LABELS[+start.slice(5, 7) - 1];
  const em = MONTH_LABELS[+end.slice(5, 7) - 1];
  const label = `${sm} ${+start.slice(8)} – ${em === sm ? "" : em + " "}${+end.slice(8)}, ${end.slice(0, 4)}`;
  return { zoom, start, end, label, columns };
}

/** Move the anchor one step back (-1) or forward (+1) at the current zoom. */
export function stepAnchor(zoom: PlannerZoom, anchor: string, dir: -1 | 1): string {
  if (zoom === "week") return addDays(weekStart(anchor), 7 * dir);
  const a = parse(anchor);
  if (zoom === "month") return fmt(new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + dir, 1)));
  return fmt(new Date(Date.UTC(a.getUTCFullYear() + dir, 0, 1)));
}

export function overlaps(e: Pick<PlannerEvent, "start" | "end">, start: string, end: string): boolean {
  if (!e.start) return false;
  const s = e.start;
  const en = e.end && e.end >= s ? e.end : s;
  return s <= end && en >= start;
}

/** Column an event is placed in (its first overlapping column). */
export function columnFor(e: PlannerEvent, w: PlannerWindow): string | null {
  const c = w.columns.find((col) => overlaps(e, col.start, col.end));
  return c ? c.key : null;
}

export interface RowTotals {
  events: number;
  network: number;
  portcos: number;
  sectors: Record<string, number>;
}

/** Totals for the events visible in the window (dashboard summary per row). */
export function windowTotals(events: PlannerEvent[], w: Pick<PlannerWindow, "start" | "end">): RowTotals {
  const t: RowTotals = { events: 0, network: 0, portcos: 0, sectors: {} };
  const portcos = new Set<string>();
  for (const e of events) {
    if (!overlaps(e, w.start, w.end)) continue;
    t.events++;
    t.network += e.networkCount || 0;
    e.portcos.forEach((p) => portcos.add(p.toLowerCase()));
    for (const s of new Set(e.sectors.map(normalizeSector).filter(Boolean)))
      t.sectors[s] = (t.sectors[s] || 0) + 1;
  }
  t.portcos = portcos.size;
  return t;
}

// ── Prior years ──────────────────────────────────────────────────
export function eventSeriesKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(19|20)\d{2}\b|'\d{2}\b/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function priorYears(e: PlannerEvent, all: PlannerEvent[]): PlannerEvent[] {
  const key = eventSeriesKey(e.name);
  if (!key || !e.start) return [];
  const yr = e.start.slice(0, 4);
  return all
    .filter((x) => x.urid !== e.urid && x.start && x.start.slice(0, 4) < yr && eventSeriesKey(x.name) === key)
    .sort((a, b) => b.start.localeCompare(a.start));
}

// ── One-time Asana enrichment & merge ───────────────────────────
/** Structural Asana event shape (avoids importing src/lib/types here). */
export interface AsanaLike {
  gid: string;
  name: string;
  date: string;
  format?: string;
  owner?: string;
  sectors: string[];
  portcos: string[];
  attendeeCount?: number;
  type?: string;
  lead?: string;
}

/** Map an Asana event to a planner subcategory (tile color). */
export function asanaSubcategory(a: Pick<AsanaLike, "name" | "type" | "lead">): string {
  const lead = (a.lead || "").toLowerCase();
  if (a.type === "dinner" || lead === "dtc") return "DTC Event";
  if (a.type === "meeting") return "DTC Curated Briefings";
  const mapped = mapTrackerCategory("", a.name);
  return mapped !== "Unassigned" ? mapped : "Other";
}

/**
 * How well a planner event matches an Asana event:
 * 3 = same Asana gid, 2 = same date + same series name, 1 = same date + overlapping names, 0 = no match.
 */
export function asanaMatchScore(e: Pick<PlannerEvent, "name" | "start" | "asanaGid">, a: AsanaLike): number {
  if (e.asanaGid && e.asanaGid === a.gid) return 3;
  if (!a.date || !e.start || e.start !== a.date) return 0;
  const ek = eventSeriesKey(e.name);
  const ak = eventSeriesKey(a.name);
  if (!ek || !ak) return 0;
  if (ek === ak) return 2;
  if (ek.includes(ak) || ak.includes(ek)) return 1;
  return 0;
}

/** Fill empty planner fields from an Asana event; never overwrites existing values. */
export function enrichEventFromAsana(e: PlannerEvent, a: AsanaLike): PlannerEvent {
  const next = { ...e };
  if (!next.asanaGid) next.asanaGid = a.gid;
  if (!next.format && a.format) next.format = a.format;
  if (!next.owner && a.owner) next.owner = a.owner;
  next.sectors = [...new Set([...next.sectors, ...a.sectors].map(normalizeSector).filter(Boolean))];
  next.portcos = [...new Set([...next.portcos, ...a.portcos].filter(Boolean))];
  next.networkCount = Math.max(next.networkCount || 0, a.attendeeCount || 0);
  const link = `https://app.asana.com/0/0/${a.gid}`;
  if (next.sourceRef && !next.sourceRef.includes(a.gid) && !/^https?:/.test(next.sourceRef))
    next.sourceRef = `${next.sourceRef} · ${link}`;
  else if (!next.sourceRef) next.sourceRef = link;
  return next;
}

/** Merge loser into keeper: keeper keeps identity, DTC status and category; empty fields filled, lists unioned. */
export function mergePlannerEvents(keeper: PlannerEvent, loser: PlannerEvent): PlannerEvent {
  const next = { ...keeper };
  const fill = (k: keyof PlannerEvent) => {
    if (!next[k] && loser[k]) (next as Record<string, unknown>)[k] = loser[k];
  };
  (["location", "format", "website", "lumaUrl", "owner", "notes", "actionsNeeded", "eventContact", "asanaGid"] as const).forEach(fill);
  next.sectors = [...new Set([...next.sectors, ...loser.sectors])];
  next.portcos = [...new Set([...next.portcos, ...loser.portcos])];
  next.partners = [...new Set([...next.partners, ...loser.partners])];
  next.networkCount = Math.max(next.networkCount || 0, loser.networkCount || 0);
  next.targetAttendees = Math.max(next.targetAttendees || 0, loser.targetAttendees || 0);
  if (!next.end && loser.end) next.end = loser.end;
  if (loser.sourceRef && !next.sourceRef.includes(loser.sourceRef))
    next.sourceRef = next.sourceRef ? `${next.sourceRef} · ${loser.sourceRef}` : loser.sourceRef;
  return next;
}

export interface AsanaEnrichPlan {
  /** urid → enriched event (includes merged losers). */
  updates: Map<string, PlannerEvent>;
  /** urids of rows merged away (to delete). */
  removed: string[];
  /** Asana events with no planner counterpart. */
  unmatched: AsanaLike[];
}

/**
 * Plan the one-time Asana enrichment: match Asana events to planner rows,
 * enrich matches, and merge same-date duplicate rows (Tracker row wins).
 */
export function planAsanaEnrichment(events: PlannerEvent[], asana: AsanaLike[]): AsanaEnrichPlan {
  const updates = new Map<string, PlannerEvent>();
  const removed: string[] = [];
  const unmatched: AsanaLike[] = [];
  const byUrid = new Map(events.map((e) => [e.urid, e]));

  for (const a of asana) {
    if (!a.gid || a.gid.startsWith("app-") || !a.name) continue;
    let best: PlannerEvent | null = null;
    let bestScore = 0;
    for (const e of events) {
      if (removed.includes(e.urid)) continue;
      const s = asanaMatchScore(byUrid.get(e.urid) || e, a);
      if (s > bestScore) {
        best = e;
        bestScore = s;
      }
    }
    if (!best || bestScore < 2) {
      if (!best) unmatched.push(a);
      continue;
    }
    const cur = updates.get(best.urid) || best;
    updates.set(best.urid, enrichEventFromAsana(cur, a));
  }

  // Merge same-date duplicate rows (name variants), e.g. a Tracker row and an Asana-added row.
  const byDate = new Map<string, PlannerEvent[]>();
  for (const e of events) {
    if (!e.start) continue;
    const list = byDate.get(e.start) || [];
    list.push(e);
    byDate.set(e.start, list);
  }
  for (const list of byDate.values()) {
    if (list.length !== 2) continue; // only auto-merge unambiguous pairs
    const [x, y] = list;
    const kx = eventSeriesKey(x.name);
    const ky = eventSeriesKey(y.name);
    if (!kx || !ky || (kx !== ky && !kx.includes(ky) && !ky.includes(kx))) continue;
    const keeper = x.source === "Tracker" ? x : y.source === "Tracker" ? y : x;
    const loser = keeper === x ? y : x;
    if (removed.includes(loser.urid)) continue;
    removed.push(loser.urid);
    const base = updates.get(keeper.urid) || keeper;
    updates.set(keeper.urid, mergePlannerEvents(base, updates.get(loser.urid) || loser));
  }
  return { updates, removed, unmatched };
}

// ── CSV import ──────────────────────────────────────────────────
export const IMPORT_FIELDS = [
  "name",
  "start",
  "end",
  "location",
  "subcategory",
  "status",
  "sectors",
  "portcos",
  "partners",
  "owner",
  "format",
  "website",
  "lumaUrl",
  "notes",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  name: "Event name",
  start: "Start date",
  end: "End date",
  location: "Location",
  subcategory: "Category",
  status: "Status",
  sectors: "Sector / Type",
  portcos: "PortCo(s)",
  partners: "Partners",
  owner: "Owner / DTC coverage",
  format: "Format",
  website: "Website",
  lumaUrl: "Luma / RSVP link",
  notes: "Notes",
};

/** Best-guess column → field mapping from CSV headers. */
export function guessImportMapping(headers: string[]): Record<number, ImportField | ""> {
  const out: Record<number, ImportField | ""> = {};
  const used = new Set<ImportField>();
  const rules: [ImportField, RegExp][] = [
    ["lumaUrl", /luma|rsvp|sidecar|registration/],
    ["website", /website|url|link/],
    ["end", /end/],
    ["start", /date|start|when/],
    ["name", /event|name|title/],
    ["location", /location|city|venue|where/],
    ["subcategory", /category/],
    ["status", /status/],
    ["sectors", /sector|type|industry|focus/],
    ["portcos", /portco|portfolio/],
    ["partners", /partner|sponsor|reseller/],
    ["owner", /owner|coverage|lead/],
    ["format", /format|virtual|in.?person/],
    ["notes", /note|comment|description/],
  ];
  headers.forEach((h, i) => {
    const s = h.trim().toLowerCase();
    const hit = rules.find(([f, re]) => !used.has(f) && re.test(s));
    out[i] = hit ? hit[0] : "";
    if (hit) used.add(hit[0]);
  });
  return out;
}

export function duplicateKey(e: Pick<PlannerEvent, "name" | "start">): string {
  return `${eventSeriesKey(e.name)}|${e.start}`;
}

/** Minimal CSV parser (quotes, BOM, , or ; or tab delimiter). */
export function parsePlannerCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const first = text.split(/\r?\n/)[0] || "";
  const delim = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Catch-all category of each partner row. */
export const ROW_FALLBACK: Record<string, string> = { [PARTNER_LED]: "Other", [BRIEFINGS]: "Other Briefings" };
/** Categories DTC leads itself: partner tags there are participants and never move the event. */
const DTC_OWNED = new Set(["dtc event", "dtc curated briefings"]);
export function isDtcOwned(sub: string): boolean {
  return DTC_OWNED.has(canonicalSubcategory(sub).toLowerCase());
}

const FIXED_NAMES = new Set(PLANNER_CATEGORIES.flatMap((c) => c.subcategories.map((s) => s.name.toLowerCase())));
/** True for a category that belongs to one partner (added with "Add partner"). */
export function isPartnerCategory(sub: string): boolean {
  return !FIXED_NAMES.has(canonicalSubcategory(sub).toLowerCase());
}

function rowIn(sub: string, cats: PlannerCategory[]): string {
  const k = canonicalSubcategory(sub).toLowerCase();
  return cats.find((c) => c.subcategories.some((s) => s.name.toLowerCase() === k))?.name || "";
}
function partnerCandidates(partner: string): string[] {
  const p = (partner || "").trim();
  if (!p) return [];
  return [p, partnerSubcategoryName(p, BRIEFINGS)].map((x) => x.toLowerCase());
}

/**
 * Category owned by an event's primary partner (first Partners tag), or "" when that
 * partner has no category of its own. Keeps the event's current row when the partner
 * has a category there (e.g. "AWS Briefings" for a briefing), else any row.
 */
export function primaryPartnerCategory(partner: string, currentSub: string, cats: PlannerCategory[]): string {
  const wanted = partnerCandidates(partner);
  if (!wanted.length) return "";
  const all = cats.flatMap((c) => c.subcategories.map((s) => ({ row: c.name, name: s.name })));
  const curRow = rowIn(currentSub, cats);
  const hits = all.filter((s) => wanted.includes(s.name.toLowerCase()));
  return (hits.find((s) => s.row === curRow) || hits[0])?.name || "";
}

type CatFields = Pick<PlannerEvent, "subcategory" | "category" | "partners">;

/**
 * Category an event shows. In the partner rows the primary partner owns the event: its own
 * category wins; when it has none (or the stored category is retired or another partner's),
 * the row's catch-all is used. Events with no partner keep their stored category.
 */
export function effectiveCategory(e: CatFields, cats: PlannerCategory[]): { subcategory: string; category: string } {
  const sub = canonicalSubcategory(e.subcategory);
  const known = rowIn(sub, cats);
  const row = known || canonicalCategory(e.category);
  if (!(PARTNER_ROWS as readonly string[]).includes(row) || isDtcOwned(sub)) return { subcategory: sub, category: known || e.category };
  const primary = (e.partners[0] || "").trim();
  const wanted = partnerCandidates(primary);
  const own = cats.find((c) => c.name === row)?.subcategories.find((s) => wanted.includes(s.name.toLowerCase()));
  if (own) return { subcategory: own.name, category: row };
  if (known && (!primary || !isPartnerCategory(sub))) return { subcategory: sub, category: row };
  return { subcategory: ROW_FALLBACK[row], category: row };
}

/**
 * Category after the Partners tags change in an editor. A primary partner with its own category
 * pulls an uncategorised or partner-row event into it; DTC-owned categories (DTC Event,
 * DTC Curated Briefings) never move.
 */
export function categoryAfterPartnerChange(e: CatFields, cats: PlannerCategory[]): { subcategory: string; category: string } {
  const row = rowIn(e.subcategory, cats) || canonicalCategory(e.category);
  const movable = !isDtcOwned(e.subcategory) && (!row || row === "Unassigned" || (PARTNER_ROWS as readonly string[]).includes(row));
  const owned = movable ? primaryPartnerCategory(e.partners[0] || "", e.subcategory, cats) : "";
  if (owned) return { subcategory: owned, category: rowIn(owned, cats) };
  return effectiveCategory(e, cats);
}

/** Partner that owns a partner category (for making it primary when the category is picked), or "". */
export function partnerOfCategory(sub: string, partnerNames: string[]): string {
  const k = canonicalSubcategory(sub).toLowerCase();
  if (!isPartnerCategory(k)) return "";
  return partnerNames.find((p) => partnerCandidates(p).includes(k)) || "";
}

/** Name contains the partner as a whole word ("Vation - Austin" yes, "Innovation Summit" no). */
export function nameMentionsPartner(name: string, partner: string): boolean {
  const p = partner.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return !!p && new RegExp(`(^|[^a-z0-9])${p}([^a-z0-9]|$)`, "i").test(name || "");
}

export interface PartnerTagEdit { urid: string; name: string; partners: string[]; subcategory: string; category: string }

/**
 * One-time briefing clean-up: events named after the partner get it as primary partner and its
 * briefing category; events filed under that category only because of a name match elsewhere
 * (e.g. "Innovation") fall back to Other Briefings. DTC-led events are never touched.
 */
export function planBriefingPartnerTags(events: PlannerEvent[], partner: string, legacySub: string): PartnerTagEdit[] {
  const own = partnerSubcategoryName(partner, BRIEFINGS);
  const mine = new Set([own.toLowerCase(), legacySub.toLowerCase()]);
  const out: PartnerTagEdit[] = [];
  for (const e of events) {
    const sub = (e.subcategory || "").trim();
    if (isDtcOwned(sub) || canonicalCategory(e.category) === DTC_LED) continue;
    const named = nameMentionsPartner(e.name, partner);
    const filed = mine.has(sub.toLowerCase()) || mine.has(canonicalSubcategory(sub).toLowerCase());
    const tagged = e.partners.some((x) => x.toLowerCase() === partner.toLowerCase());
    if (named && (filed || canonicalCategory(e.category) === BRIEFINGS)) {
      const partners = [partner, ...e.partners.filter((x) => x.toLowerCase() !== partner.toLowerCase())];
      if (partners.join("|") !== e.partners.join("|") || sub !== own) out.push({ urid: e.urid, name: e.name, partners, subcategory: own, category: BRIEFINGS });
    } else if (filed && !tagged) {
      out.push({ urid: e.urid, name: e.name, partners: e.partners, subcategory: ROW_FALLBACK[BRIEFINGS], category: BRIEFINGS });
    }
  }
  return out;
}

// ── Potential row index ─────────────────────────────────────────
export interface PotentialIndexEntry {
  /** Category row the entry belongs to (DTC-led, Partner-led, Briefings, or Unassigned). */
  row: string;
  name: string;
  /** Potential events in view with this category. */
  count: number;
}

/**
 * Left index for the Potential row: the same categories and partners as the three rows above,
 * in the same order, each with how many potential events it holds. "No category" shows only when used.
 */
export function potentialIndex(events: Pick<PlannerEvent, "subcategory">[], cats: PlannerCategory[]): PotentialIndexEntry[] {
  const counts = new Map<string, number>();
  for (const e of events) {
    const k = canonicalSubcategory(e.subcategory).toLowerCase();
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const out: PotentialIndexEntry[] = [];
  for (const c of cats) {
    for (const s of c.subcategories) {
      const count = counts.get(s.name.toLowerCase()) || 0;
      if (c.name === "Unassigned" && !count) continue;
      out.push({ row: c.name, name: s.name, count });
    }
  }
  return out;
}

/** "All" in the Potential index = every category that actually has potential events (not every category). */
export function availablePotential(index: PotentialIndexEntry[]): string[] {
  return index.filter((x) => x.count > 0).map((x) => x.name);
}

/** Potential-row pick: nothing picked shows everything; otherwise only the picked categories. */
export function matchesPotentialPick(e: Pick<PlannerEvent, "subcategory">, picked: string[]): boolean {
  if (!picked.length) return true;
  const k = canonicalSubcategory(e.subcategory).toLowerCase();
  return picked.some((p) => p.toLowerCase() === k);
}

// ── Row "Show all" (category ticks are a per-row safety net, not a trap) ─────────
/** Category ticks in a row's index: nothing ticked means every category shows. */
export function matchesCategoryTicks(e: Pick<PlannerEvent, "subcategory">, subFilter: string[]): boolean {
  if (!subFilter.length) return true;
  return subFilter.includes(canonicalSubcategory(e.subcategory));
}

/** Events shown in one planner row: the row's events following the index ticks, or everything when that row's "Show all" is on. */
export function rowEventsFor<T extends Pick<PlannerEvent, "subcategory">>(rowEvents: T[], subFilter: string[], showAll: boolean): T[] {
  return showAll ? rowEvents : rowEvents.filter((e) => matchesCategoryTicks(e, subFilter));
}

/** How many events in a row the index ticks are hiding — the count on that row's "Show all" button. */
export function hiddenByTicks(rowEvents: Pick<PlannerEvent, "subcategory">[], subFilter: string[]): number {
  return rowEvents.filter((e) => !matchesCategoryTicks(e, subFilter)).length;
}

/** Typed attendee numbers are trusted only for events up to this date (history carried over from Asana); later events count only people listed by name. */
export const TYPED_ATTENDEE_CUTOFF = "2026-12-10";
/** Temporary ceiling for historical typed headcounts; real listed attendance is never capped. */
export const TYPED_ATTENDEE_CAP = 200;
/** Attendees: listed people, or the larger capped typed number for events on or before the cutoff. */
export function eventHeadcount(e: Pick<PlannerEvent, "start" | "networkCount">, listed: number): number {
  const historical = !!e.start && e.start <= TYPED_ATTENDEE_CUTOFF;
  return historical ? Math.max(Math.min(e.networkCount || 0, TYPED_ATTENDEE_CAP), listed) : listed;
}
