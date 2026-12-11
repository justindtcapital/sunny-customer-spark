// Events dashboard: pure aggregation over Event Planner rows (no I/O).
import { PLANNER_CATEGORIES, canonicalSubcategory, plannerCategories, type PlannerAttendee, type PlannerEvent, type PlannerPartnerCategory, type PlannerSubcategory } from "@/lib/event-planner";

export const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Event types in Events-page order (subcategories carry the tile colors). */
export const EVENT_TYPES: PlannerSubcategory[] = PLANNER_CATEGORIES.flatMap((c) => c.subcategories);
/** Event types including partner categories added on the Events page (e.g. Vation Briefings). */
export function eventTypesFor(extras: PlannerPartnerCategory[] = []): PlannerSubcategory[] {
  return plannerCategories(extras).flatMap((c) => c.subcategories);
}

export function eventType(e: Pick<PlannerEvent, "subcategory">, types: PlannerSubcategory[] = EVENT_TYPES): string {
  const sub = canonicalSubcategory(e.subcategory || "").toLowerCase();
  return types.find((t) => t.name.toLowerCase() === sub)?.name ?? "Unassigned";
}

/** 0-11 month of the event's start in the given year, else null. */
export function eventMonth(e: Pick<PlannerEvent, "start">, year: number): number | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(e.start || "");
  if (!m || Number(m[1]) !== year) return null;
  return Number(m[2]) - 1;
}

export type MonthRow = { month: string; index: number; total: number; key?: string; year?: number } & Record<string, number | string | undefined>;

/** One row per month with a count per event type, for the stacked bar chart. */
export function monthlyByType(events: PlannerEvent[], year: number, types: PlannerSubcategory[] = EVENT_TYPES): MonthRow[] {
  const rows: MonthRow[] = MONTH_LABELS.map((month, index) => {
    const r: MonthRow = { month, index, total: 0 };
    for (const t of types) r[t.name] = 0;
    return r;
  });
  for (const e of events) {
    const m = eventMonth(e, year);
    if (m == null) continue;
    const t = eventType(e, types);
    rows[m][t] = (rows[m][t] as number) + 1;
    rows[m].total += 1;
  }
  return rows;
}

/** Events in the year, or in one month of it when month is set. */
export function eventsInScope(events: PlannerEvent[], year: number, month: number | null): PlannerEvent[] {
  return events.filter((e) => {
    const m = eventMonth(e, year);
    return m != null && (month == null || m === month);
  });
}

export interface Bar { label: string; value: number }

const sortBars = (map: Map<string, number>): Bar[] =>
  [...map].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));

function tally(events: PlannerEvent[], keys: (e: PlannerEvent) => string[]): Bar[] {
  const map = new Map<string, number>();
  for (const e of events) for (const k of new Set(keys(e).map((v) => v.trim()).filter(Boolean))) map.set(k, (map.get(k) ?? 0) + 1);
  return sortBars(map);
}

/** City = first part of the location ("Austin, TX" → "Austin"); virtual events group together. */
export function eventCity(location: string): string {
  const first = (location || "").split(/[,·|\n]/)[0].trim();
  if (!first) return "";
  return /virtual|online|zoom|teams/i.test(first) ? "Virtual" : first;
}

export interface EventBreakdowns {
  attendeesPerEvent: Bar[];
  perPortco: Bar[];
  perDomain: Bar[];
  perCity: Bar[];
  perType: Bar[];
}

export function eventBreakdowns(scoped: PlannerEvent[], attendees: PlannerAttendee[], types: PlannerSubcategory[] = EVENT_TYPES): EventBreakdowns {
  const byEvent = new Map<string, Set<string>>();
  for (const a of attendees) {
    const who = (a.email || a.name || "").trim().toLowerCase();
    if (!who) continue;
    if (!byEvent.has(a.eventUrid)) byEvent.set(a.eventUrid, new Set());
    byEvent.get(a.eventUrid)!.add(who);
  }
  const attendeesPerEvent = scoped
    .map((e) => ({ label: e.name, value: byEvent.get(e.urid)?.size ?? 0 }))
    .filter((b) => b.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return {
    attendeesPerEvent,
    perPortco: tally(scoped, (e) => e.portcos),
    perDomain: tally(scoped, (e) => e.sectors),
    perCity: tally(scoped, (e) => [eventCity(e.location)]),
    perType: tally(scoped, (e) => [eventType(e, types)]),
  };
}

/** Years that have dated events, newest first (always includes the current year). */
export function eventYears(events: PlannerEvent[], current: number): number[] {
  const ys = new Set<number>([current]);
  for (const e of events) {
    const m = /^(\d{4})-/.exec(e.start || "");
    if (m) ys.add(Number(m[1]));
  }
  return [...ys].sort((a, b) => b - a);
}

// ── Broad view: three categories × firm/pipeline status ─────────────
import { BRIEFINGS as _BRIEFINGS, DTC_LED as _DTC_LED, PARTNER_LED as _PARTNER_LED, dtcStatusOf as _dtcStatusOf, eventHeadcount as _eventHeadcount } from "@/lib/event-planner";

/** The three dashboard categories (plus a grey bucket for anything uncategorised). */
export const BROAD_CATEGORIES = [
  { key: _DTC_LED, label: "DTC-led", color: "purple" },
  { key: _PARTNER_LED, label: "Partner-led", color: "rose" },
  { key: _BRIEFINGS, label: "Briefings", color: "blue" },
  { key: "Unassigned", label: "Uncategorised", color: "slate" },
] as const;

/** Dashboard status choices; Considering and Potential are pipeline (drawn faded). */
export const DASHBOARD_STATUSES = ["Completed", "Confirmed", "Considering", "Potential"] as const;
export const PIPELINE_STATUSES: readonly string[] = ["Considering", "Potential"];

export function broadCategory(e: Pick<PlannerEvent, "category">): string {
  return BROAD_CATEGORIES.find((c) => c.key === e.category)?.label ?? "Uncategorised";
}

export const pipelineKey = (label: string) => `${label} (pipeline)`;

/** One row per month: firm count per broad category plus a separate pipeline count. */
export function monthlyByBroad(events: PlannerEvent[], year: number, today = ""): MonthRow[] {
  const rows: MonthRow[] = MONTH_LABELS.map((month, index) => {
    const r: MonthRow = { month, index, total: 0 };
    for (const c of BROAD_CATEGORIES) { r[c.label] = 0; r[pipelineKey(c.label)] = 0; }
    return r;
  });
  for (const e of events) {
    const m = eventMonth(e, year);
    if (m == null) continue;
    const label = broadCategory(e);
    const k = PIPELINE_STATUSES.includes(_dtcStatusOf(e, today)) ? pipelineKey(label) : label;
    rows[m][k] = (rows[m][k] as number) + 1;
    rows[m].total += 1;
  }
  return rows;
}

export interface RollingMonth {
  key: string;
  label: string;
  year: number;
  month: number;
}

/** Thirteen calendar months: six before today, today's month, then six after. */
export function rollingMonths(today: string): RollingMonth[] {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(today);
  if (!match) throw new Error("rollingMonths expects an ISO date");
  const current = Number(match[1]) * 12 + Number(match[2]) - 1;
  return Array.from({ length: 13 }, (_, index) => {
    const value = current + index - 6;
    const year = Math.floor(value / 12);
    const month = ((value % 12) + 12) % 12;
    return {
      key: `${year}-${String(month + 1).padStart(2, "0")}`,
      label: `${MONTH_LABELS[month]} ’${String(year).slice(-2)}`,
      year,
      month,
    };
  });
}

export function eventMonthKey(e: Pick<PlannerEvent, "start">): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(e.start || "") ? e.start.slice(0, 7) : null;
}

/** Stacked monthly counts for the rolling window centred on today. */
export function monthlyByBroadRolling(events: PlannerEvent[], today: string): MonthRow[] {
  const months = rollingMonths(today);
  const rows: MonthRow[] = months.map((m, index) => {
    const row: MonthRow = { month: m.label, index, total: 0, key: m.key, year: m.year };
    for (const c of BROAD_CATEGORIES) { row[c.label] = 0; row[pipelineKey(c.label)] = 0; }
    return row;
  });
  const rowByKey = new Map(rows.map((row) => [row.key, row]));
  for (const event of events) {
    const monthKey = eventMonthKey(event);
    if (!monthKey) continue;
    const row = rowByKey.get(monthKey);
    if (!row) continue;
    const label = broadCategory(event);
    const statusKey = PIPELINE_STATUSES.includes(_dtcStatusOf(event, today)) ? pipelineKey(label) : label;
    row[statusKey] = (row[statusKey] as number) + 1;
    row.total += 1;
  }
  return rows;
}

/** Events in the full rolling window, or in its selected month. */
export function eventsInRollingScope(events: PlannerEvent[], today: string, month: number | null): PlannerEvent[] {
  const months = rollingMonths(today);
  const selected = month == null ? null : months[month]?.key;
  if (month != null && !selected) return [];
  const keys = new Set(months.map((m) => m.key));
  return events.filter((event) => {
    const key = eventMonthKey(event);
    return key != null && keys.has(key) && (selected == null || key === selected);
  });
}

/** Events per partner: the primary (first) partner tag, else "No partner". */
export function eventsPerPartner(events: PlannerEvent[]): Bar[] {
  return tally(events, (e) => [e.partners?.[0]?.trim() || "No partner"]);
}

// ── Key metrics pane ────────────────────────────────────────────────
export interface EventKeyMetrics {
  /** Completed events in the six months back plus the current month. */
  past: { completed: number; attendees: number; perCategory: Bar[]; perCity: Bar[]; perDomain: Bar[] };
  /** Events still ahead inside the window, by DTC status; total = planned = Confirmed + Considering (Potential is an idea, not a plan). */
  planning: { confirmed: number; considering: number; potential: number; total: number };
  /** Official PortCos named on at least one completed or planned event in the window. */
  coverage: { covered: number; total: number; rate: number | null; past: number; upcoming: number };
  /** Average recorded attendees per completed event: this window's past months vs the six months before. */
  attendeeGrowth: { recent: number | null; prior: number | null; rate: number | null };
  /** Attendee rows marked Attended out of all rows (invited, registered, attended) on completed events. */
  conversion: { attended: number; invited: number; rate: number | null };
}

const who = (a: Pick<PlannerAttendee, "email" | "name">) => (a.email || a.name || "").trim().toLowerCase();

/** Distinct people per event: everyone listed, those not merely invited, and those marked Attended. */
export function attendeeIndex(attendees: PlannerAttendee[]) {
  const all = new Map<string, Set<string>>();
  const came = new Map<string, Set<string>>();
  const attended = new Map<string, Set<string>>();
  for (const a of attendees) {
    const id = who(a);
    if (!id) continue;
    const add = (map: Map<string, Set<string>>) => { if (!map.has(a.eventUrid)) map.set(a.eventUrid, new Set()); map.get(a.eventUrid)!.add(id); };
    add(all);
    if (a.status !== "Invited") add(came);
    if (a.status === "Attended") add(attended);
  }
  /** People listed; historical events (see TYPED_ATTENDEE_CUTOFF) may use a larger typed number. */
  const headcount = (e: Pick<PlannerEvent, "urid" | "networkCount" | "start">) => _eventHeadcount(e, came.get(e.urid)?.size ?? 0);
  /** Only people listed by name on the event (never an estimated number). */
  const listed = (e: Pick<PlannerEvent, "urid">) => came.get(e.urid)?.size ?? 0;
  return { all, came, attended, headcount, listed };
}

/** A planned event is still ahead and Confirmed or Considering; Potential events are ideas and never count as planned. */
export const PLANNED_STATUSES: readonly string[] = ["Confirmed", "Considering"];

/** Months around today: `back` months before the current one through `ahead` months after it. */
export function monthsAround(today: string, back: number, ahead: number): RollingMonth[] {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(today);
  if (!match) throw new Error("monthsAround expects an ISO date");
  const current = Number(match[1]) * 12 + Number(match[2]) - 1;
  return Array.from({ length: back + ahead + 1 }, (_, index) => {
    const value = current + index - back;
    const year = Math.floor(value / 12);
    const month = ((value % 12) + 12) % 12;
    return { key: `${year}-${String(month + 1).padStart(2, "0")}`, label: `${MONTH_LABELS[month]} ’${String(year).slice(-2)}`, year, month };
  });
}

/** The dashboard's event sets: completed in the past months, completed in the six months before, still ahead (not declined), and planned (ahead, Confirmed or Considering). */
export function eventWindows(events: PlannerEvent[], today: string) {
  const months = rollingMonths(today);
  const windowKeys = new Set(months.map((m) => m.key));
  const pastKeys = new Set(months.slice(0, 7).map((m) => m.key));
  const priorKeys = new Set(rollingMonths(`${months[0]?.key ?? today.slice(0, 7)}-01`).slice(0, 6).map((m) => m.key));
  const completed = events.filter((e) => _dtcStatusOf(e, today) === "Completed");
  const ahead = events.filter((e) => windowKeys.has(eventMonthKey(e) ?? "") && (e.end || e.start) >= today && _dtcStatusOf(e, today) !== "Declined");
  return {
    past: completed.filter((e) => pastKeys.has(eventMonthKey(e) ?? "")),
    prior: completed.filter((e) => priorKeys.has(eventMonthKey(e) ?? "")),
    ahead,
    planned: ahead.filter((e) => PLANNED_STATUSES.includes(_dtcStatusOf(e, today))),
  };
}

/** Completed events in the last twelve months (the backward-looking Attendees and Network tiles). */
export function trailingCompleted(events: PlannerEvent[], today: string): PlannerEvent[] {
  const keys = new Set(monthsAround(today, 11, 0).map((m) => m.key));
  return events.filter((e) => _dtcStatusOf(e, today) === "Completed" && keys.has(eventMonthKey(e) ?? ""));
}

/** Headline numbers for the Events dashboard. */
export function eventKeyMetrics(events: PlannerEvent[], attendees: PlannerAttendee[], today: string, officialPortcos: string[] = []): EventKeyMetrics {
  const { all, attended, headcount } = attendeeIndex(attendees);
  const { past, prior, ahead, planned } = eventWindows(events, today);
  const count = (status: string) => ahead.filter((e) => _dtcStatusOf(e, today) === status).length;
  const confirmed = count("Confirmed"), considering = count("Considering"), potential = count("Potential");

  const average = (list: PlannerEvent[]) => {
    const counts = list.map(headcount).filter((n) => n > 0);
    return counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : null;
  };
  const recentAvg = average(past), priorAvg = average(prior);

  const official = new Set(officialPortcos.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const named = (list: PlannerEvent[]) => {
    const set = new Set<string>();
    for (const e of list) for (const p of e.portcos ?? []) { const k = p.trim().toLowerCase(); if (official.has(k)) set.add(k); }
    return set;
  };
  const pastSet = named(past), upcomingSet = named(planned);
  const covered = new Set([...pastSet, ...upcomingSet]).size;

  let invitedRows = 0, attendedRows = 0;
  for (const e of past) { invitedRows += all.get(e.urid)?.size ?? 0; attendedRows += attended.get(e.urid)?.size ?? 0; }

  return {
    past: {
      completed: past.length,
      attendees: past.reduce((n, e) => n + headcount(e), 0),
      perCategory: tally(past, (e) => [broadCategory(e)]),
      perCity: tally(past, (e) => [eventCity(e.location)]),
      perDomain: tally(past, (e) => e.sectors ?? []),
    },
    planning: { confirmed, considering, potential, total: confirmed + considering },
    coverage: { covered, total: official.size, rate: official.size ? covered / official.size : null, past: pastSet.size, upcoming: upcomingSet.size },
    attendeeGrowth: { recent: recentAvg, prior: priorAvg, rate: recentAvg != null && priorAvg ? (recentAvg - priorAvg) / priorAvg : null },
    conversion: { attended: attendedRows, invited: invitedRows, rate: invitedRows ? attendedRows / invitedRows : null },
  };
}

// ── Tile views: one tile per topic; each redraws the chart and opens its own detail cards ──
export const EVENT_VIEWS = ["events", "partners", "portcos", "people", "funnel", "outreach"] as const;
export type EventView = (typeof EVENT_VIEWS)[number];
/** The view named in the link, or the first tile when the link names none (or an unknown one); the retired Attendees and Network tiles open People. */
export const eventViewOf = (raw: unknown): EventView =>
  EVENT_VIEWS.find((v) => v === raw) ?? (raw === "attendees" || raw === "network" ? "people" : "events");

export const hasPartner = (e: Pick<PlannerEvent, "partners">) => !!e.partners?.[0]?.trim();
/** Every partner tagged on an event. */
export const partnersOf = (e: Pick<PlannerEvent, "partners">) => (e.partners ?? []).map((p) => p.trim()).filter(Boolean);
export const isVirtualEvent = (e: Pick<PlannerEvent, "location" | "format">) =>
  eventCity(e.location) === "Virtual" || /virtual|online|webinar/i.test(e.format || "");

/** One stacked series of the chart; color is a planner color name. */
export interface ChartSeries { key: string; color: string; faded?: boolean }
/** A tile's chart: one row per period (month or week), its series, and the period an ISO date falls in (null outside the chart). */
export interface ViewChart { rows: MonthRow[]; series: ChartSeries[]; todayLabel?: string; bucketOf: (isoDate: string) => string | null; /** Steps of a funnel sit side by side instead of stacking. */ sideBySide?: boolean }

interface Bucket { key: string; label: string; year?: number }
const monthOf = (date: string) => (/^\d{4}-\d{2}-\d{2}/.test(date || "") ? date.slice(0, 7) : null);

function blankChart(buckets: Bucket[], series: ChartSeries[], today: string, rawBucket: (date: string) => string | null = monthOf) {
  const rows: MonthRow[] = buckets.map((m, index) => {
    const row: MonthRow = { month: m.label, index, total: 0, key: m.key, ...(m.year == null ? {} : { year: m.year }) };
    for (const s of series) row[s.key] = 0;
    return row;
  });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const bucketOf = (date: string) => { const k = rawBucket(date); return k && byKey.has(k) ? k : null; };
  const bump = (date: string, key: string, n = 1) => {
    const row = byKey.get(bucketOf(date) ?? "");
    if (!row || n <= 0) return;
    row[key] = ((row[key] as number | undefined) ?? 0) + n;
    row.total += n;
  };
  const todayLabel = byKey.get(bucketOf(today) ?? "")?.month;
  const finish = (): ViewChart => ({ rows, series: series.filter((s) => rows.some((r) => (r[s.key] as number) > 0)), bucketOf, ...(todayLabel ? { todayLabel } : {}) });
  return { rows, bump, bucketOf, finish };
}
const live = (events: PlannerEvent[], today: string) => events.filter((e) => _dtcStatusOf(e, today) !== "Declined");
/** Completed, Confirmed and Considering events: what every count except the Events chart's Potential bars uses. */
const firm = (events: PlannerEvent[], today: string) => events.filter((e) => { const s = _dtcStatusOf(e, today); return s === "Completed" || PLANNED_STATUSES.includes(s); });

/** Every event in the rolling window that was not declined. */
export function windowEvents(events: PlannerEvent[], today: string): PlannerEvent[] {
  const keys = new Set(rollingMonths(today).map((m) => m.key));
  return live(events, today).filter((e) => keys.has(eventMonthKey(e) ?? ""));
}

/** Events tile: events per month by DTC status (declined events left out; the page starts with Potential switched off). */
export function eventsStatusChart(events: PlannerEvent[], today: string): ViewChart {
  const series: ChartSeries[] = [
    { key: "Completed", color: "purple" }, { key: "Confirmed", color: "blue" },
    { key: "Considering", color: "amber", faded: true }, { key: "Potential", color: "slate", faded: true },
  ];
  const c = blankChart(rollingMonths(today), series, today);
  for (const e of live(events, today)) c.bump(e.start, _dtcStatusOf(e, today));
  return c.finish();
}

const PARTNER_COLORS = ["rose", "blue", "amber", "teal", "purple", "emerald", "orange", "sky", "fuchsia", "olive", "indigo", "coral", "gold", "plum"];
/** Partners tile: partner events per month with one series per partner (every partner tagged; Potential events left out). */
export function partnersChart(events: PlannerEvent[], today: string): ViewChart {
  const keys = new Set(rollingMonths(today).map((m) => m.key));
  const mine = firm(events, today).filter((e) => hasPartner(e) && keys.has(eventMonthKey(e) ?? ""));
  const names = tally(mine, partnersOf).map((b) => b.label);
  const series: ChartSeries[] = names.map((key, i) => ({ key, color: PARTNER_COLORS[i % PARTNER_COLORS.length] ?? "slate" }));
  const c = blankChart(rollingMonths(today), series, today);
  for (const e of mine) for (const p of new Set(partnersOf(e))) c.bump(e.start, p);
  return c.finish();
}

const DOMAIN_COLORS: [string, string][] = [["Data", "blue"], ["AI", "purple"], ["Cloud", "sky"], ["Security", "rose"], ["Supply Chain", "amber"], ["Silicon", "teal"], ["Other", "slate"]];
/** PortCo tile: distinct active PortCos on events each month (planned included, Potential left out), by the PortCo's own domain. */
export function portcosChart(events: PlannerEvent[], today: string, activeNames: string[], domains: Record<string, string> = {}): ViewChart {
  const active = new Set(activeNames.map((p) => p.trim().toLowerCase()));
  const domainOf = new Map(Object.entries(domains).map(([name, d]) => [name.trim().toLowerCase(), d]));
  const series: ChartSeries[] = DOMAIN_COLORS.map(([key, color]) => ({ key, color }));
  const c = blankChart(rollingMonths(today), series, today);
  const seen = new Set<string>();
  for (const e of firm(events, today)) {
    const monthKey = eventMonthKey(e);
    for (const p of e.portcos ?? []) {
      const k = p.trim().toLowerCase();
      if (!active.has(k) || seen.has(`${monthKey}|${k}`)) continue;
      seen.add(`${monthKey}|${k}`);
      const d = domainOf.get(k) ?? "Other";
      c.bump(e.start, series.some((s) => s.key === d) ? d : "Other");
    }
  }
  return c.finish();
}

export const NETWORK_SERIES = "Already in the network";
export const PROSPECT_SERIES = "New prospects";
export const NEW_SERIES = "New to the network";
/** Network record → already in the network; Prospect record → new prospect; anyone else (guests) → new to the network. */
const networkGroup = (a: Pick<PlannerAttendee, "kind">) => {
  const k = (a.kind || "").trim().toLowerCase();
  return k === "network" ? NETWORK_SERIES : k === "prospect" ? PROSPECT_SERIES : NEW_SERIES;
};

/** People tile: named people who came to completed events over the last twelve months, by how they sit in the CRM (estimated numbers never count). */
export function networkChart(events: PlannerEvent[], today: string, attendees: PlannerAttendee[]): ViewChart {
  const series: ChartSeries[] = [{ key: NETWORK_SERIES, color: "emerald" }, { key: PROSPECT_SERIES, color: "amber" }, { key: NEW_SERIES, color: "sky" }];
  const c = blankChart(monthsAround(today, 11, 0), series, today);
  const start = new Map(trailingCompleted(events, today).map((e) => [e.urid, e.start]));
  const seen = new Set<string>();
  for (const a of attendees) {
    const id = who(a);
    if (!id || a.status === "Invited" || !start.has(a.eventUrid) || seen.has(`${a.eventUrid}|${id}`)) continue;
    seen.add(`${a.eventUrid}|${id}`);
    c.bump(start.get(a.eventUrid) ?? "", networkGroup(a));
  }
  return c.finish();
}

/** Distinct people who came to the given events: already in the network, new prospects, new to the network; plus new names and network people per event. */
export function networkMix(events: PlannerEvent[], attendees: PlannerAttendee[]) {
  const names = new Map(events.map((e) => [e.urid, e.name]));
  const rank = [NEW_SERIES, PROSPECT_SERIES, NETWORK_SERIES];
  const person = new Map<string, number>();
  const fresh = new Map<string, Set<string>>(), known = new Map<string, Set<string>>();
  for (const a of attendees) {
    const id = who(a);
    if (!id || a.status === "Invited" || !names.has(a.eventUrid)) continue;
    const group = networkGroup(a);
    person.set(id, Math.max(person.get(id) ?? 0, rank.indexOf(group)));
    const map = group === NETWORK_SERIES ? known : fresh;
    if (!map.has(a.eventUrid)) map.set(a.eventUrid, new Set());
    map.get(a.eventUrid)!.add(id);
  }
  const bars = (map: Map<string, Set<string>>): Bar[] => [...map].map(([urid, set]) => ({ label: names.get(urid) ?? urid, value: set.size }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const of = (i: number) => [...person.values()].filter((v) => v === i).length;
  const network = of(2);
  return { total: person.size, network, prospects: of(1), fresh: of(0), rate: person.size ? network / person.size : null, newPerEvent: bars(fresh), networkPerEvent: bars(known) };
}

/** An event campaign as the dashboard counts it: demand (outreach before an event) or follow-up after one. */
export interface OutreachCampaign { id: string; name: string; kind: "Demand" | "Follow-up"; events: string[]; owner: string; created: string; status: string; members: number; /** People whose latest result is Confirmed. */ confirmed?: number }
export interface OutreachSend { campaignId: string; date: string }

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const mondayOf = (date: string): string | null => {
  const t = Date.parse(`${(date || "").slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : isoDay(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY);
};
/** The weeks (Monday start) from 60 days before today to 60 days after. */
export function outreachWeeks(today: string): { key: string; label: string }[] {
  const now = Date.parse(`${today}T00:00:00Z`);
  const first = Date.parse(`${mondayOf(isoDay(now - 60 * DAY)) ?? today}T00:00:00Z`);
  const last = Date.parse(`${mondayOf(isoDay(now + 60 * DAY)) ?? today}T00:00:00Z`);
  const weeks: { key: string; label: string }[] = [];
  for (let t = first; t <= last; t += 7 * DAY) {
    const key = isoDay(t);
    weeks.push({ key, label: `${MONTH_LABELS[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(8, 10))}` });
  }
  return weeks;
}

/** Outreach tile: campaign messages sent per week, 60 days back and ahead, demand vs follow-up campaigns. */
export function outreachChart(campaigns: OutreachCampaign[], sends: OutreachSend[], today: string): ViewChart {
  const series: ChartSeries[] = [{ key: "Demand", color: "blue" }, { key: "Follow-up", color: "emerald" }];
  const c = blankChart(outreachWeeks(today), series, today, mondayOf);
  const kind = new Map(campaigns.map((x) => [x.id, x.kind]));
  for (const s of sends) { const k = kind.get(s.campaignId); if (k) c.bump(s.date, k); }
  return c.finish();
}

/** Messages sent and the campaigns behind them, for the dates the scope accepts. */
export function outreachSummary(campaigns: OutreachCampaign[], sends: OutreachSend[], inScope: (date: string) => boolean) {
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  const sentBy = new Map<string, number>();
  for (const s of sends) if (byId.has(s.campaignId) && inScope(s.date)) sentBy.set(s.campaignId, (sentBy.get(s.campaignId) ?? 0) + 1);
  const active = campaigns.filter((c) => sentBy.has(c.id) || inScope(c.created)).sort((a, b) => b.created.localeCompare(a.created));
  const sentOf = (kind: OutreachCampaign["kind"]) => active.filter((c) => c.kind === kind).reduce((n, c) => n + (sentBy.get(c.id) ?? 0), 0);
  return {
    sent: sentOf("Demand") + sentOf("Follow-up"), demandSent: sentOf("Demand"), followUpSent: sentOf("Follow-up"),
    demand: active.filter((c) => c.kind === "Demand"), followUp: active.filter((c) => c.kind === "Follow-up"),
    sentPerCampaign: active.filter((c) => sentBy.has(c.id)).map((c) => ({ label: c.name, value: sentBy.get(c.id) ?? 0 })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)),
  };
}

/** The campaigns that belong to an event: they tag it, or their name contains the event's full name. */
export function campaignsForEvent(event: Pick<PlannerEvent, "name">, campaigns: OutreachCampaign[]): OutreachCampaign[] {
  const name = event.name.trim().toLowerCase();
  if (!name) return [];
  return campaigns.filter((c) => c.events.some((n) => n.trim().toLowerCase() === name) || (name.length >= 6 && c.name.toLowerCase().includes(name)));
}

export const FUNNEL_STEPS = ["Targeted capacity", "Invited", "Outreach sent", "Accepted", "Attended", "Follow-up sent"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];
/** One event's funnel. A step is 0 when nothing was recorded for it — an attendee upload alone says nothing about who was invited. */
export interface EventFunnelRow { event: PlannerEvent; target: number; invited: number; outreach: number; accepted: number; attended: number; /** Messages sent by the event's follow-up campaigns. */ followUp: number; /** Estimated attendance on an event with nobody listed (history only). */ estimated: number }
const FUNNEL_FIELD: Record<FunnelStep, "target" | "invited" | "outreach" | "accepted" | "attended" | "followUp"> = { "Targeted capacity": "target", Invited: "invited", "Outreach sent": "outreach", Accepted: "accepted", Attended: "attended", "Follow-up sent": "followUp" };
export const funnelValue = (row: EventFunnelRow, step: FunnelStep) => row[FUNNEL_FIELD[step]];

/**
 * Funnel per event, from real records only:
 * invited = people on its outreach campaigns or its attendee list, counted only when an invite was recorded (a campaign, or someone marked Invited);
 * outreach = messages sent by its outreach campaigns; accepted = people Registered or Attended (or marked Confirmed on a campaign), counted only when
 * invites or registrations were recorded; attended = people marked Attended; follow-up = messages sent by its follow-up campaigns.
 */
export function eventFunnel(events: PlannerEvent[], attendees: PlannerAttendee[], campaigns: OutreachCampaign[], sends: OutreachSend[]): EventFunnelRow[] {
  const { all, came, attended } = attendeeIndex(attendees);
  const hasStatus = (status: string) => new Set(attendees.filter((a) => a.status === status).map((a) => a.eventUrid));
  const invitedRows = hasStatus("Invited"), registeredRows = hasStatus("Registered");
  const demand = campaigns.filter((c) => c.kind === "Demand"), followUps = campaigns.filter((c) => c.kind === "Follow-up");
  const sentBy = new Map<string, number>();
  for (const s of sends) sentBy.set(s.campaignId, (sentBy.get(s.campaignId) ?? 0) + 1);
  return events.map((event) => {
    const mine = campaignsForEvent(event, demand);
    const sum = (of: (c: OutreachCampaign) => number) => mine.reduce((n, c) => n + of(c), 0);
    const listedAll = all.get(event.urid)?.size ?? 0, listedCame = came.get(event.urid)?.size ?? 0;
    const confirmed = sum((c) => c.confirmed ?? 0);
    const inviteTracked = mine.length > 0 || invitedRows.has(event.urid);
    const acceptTracked = inviteTracked || registeredRows.has(event.urid) || confirmed > 0;
    return {
      event,
      target: Math.max(0, event.targetAttendees || 0),
      invited: inviteTracked ? Math.max(listedAll, sum((c) => c.members)) : 0,
      outreach: sum((c) => sentBy.get(c.id) ?? 0),
      accepted: acceptTracked ? Math.max(listedCame, confirmed) : 0,
      attended: attended.get(event.urid)?.size ?? 0,
      followUp: campaignsForEvent(event, followUps).reduce((n, c) => n + (sentBy.get(c.id) ?? 0), 0),
      estimated: listedCame ? 0 : _eventHeadcount(event, 0),
    };
  });
}

/** Totals per step, and each conversion measured only over the events that recorded both of its steps. */
export function funnelSummary(rows: EventFunnelRow[]) {
  const total = (step: FunnelStep, list = rows) => list.reduce((n, r) => n + funnelValue(r, step), 0);
  const tracked = (step: FunnelStep) => rows.filter((r) => funnelValue(r, step) > 0).length;
  const rate = (from: FunnelStep, to: FunnelStep) => {
    const both = rows.filter((r) => funnelValue(r, from) > 0 && funnelValue(r, to) > 0);
    const base = total(from, both);
    return { events: both.length, rate: base ? total(to, both) / base : null };
  };
  return {
    events: rows.length,
    steps: FUNNEL_STEPS.map((step) => ({ step, value: total(step), events: tracked(step) })),
    reached: rate("Invited", "Outreach sent"), acceptance: rate("Invited", "Accepted"), showUp: rate("Accepted", "Attended"), followedUp: rate("Attended", "Follow-up sent"),
    estimatedOnly: rows.filter((r) => r.estimated > 0).length,
  };
}

/** Funnel tile: targeted capacity and the recorded steps per month, side by side, for completed and planned events in the rolling window. */
export function funnelChart(rows: EventFunnelRow[], today: string): ViewChart {
  const colors: Record<FunnelStep, string> = { "Targeted capacity": "purple", Invited: "slate", "Outreach sent": "blue", Accepted: "amber", Attended: "emerald", "Follow-up sent": "teal" };
  const c = blankChart(rollingMonths(today), FUNNEL_STEPS.map((key) => ({ key, color: colors[key] })), today);
  for (const r of rows) for (const step of FUNNEL_STEPS) c.bump(r.event.start, step, funnelValue(r, step));
  return { ...c.finish(), sideBySide: true };
}

/** Completed and planned events in the rolling window: the events the funnel is measured over. */
export function funnelEvents(events: PlannerEvent[], today: string): PlannerEvent[] {
  const keys = new Set(rollingMonths(today).map((m) => m.key));
  return firm(events, today).filter((e) => keys.has(eventMonthKey(e) ?? ""));
}

/** One campaign on an event, with how far it has got: people on it, messages sent, people confirmed. */
export interface CampaignLine { id: string; name: string; kind: OutreachCampaign["kind"]; status: string; owner: string; people: number; sent: number; confirmed: number }
/**
 * Events with a campaign of the given kind (the campaign tags the event, or its name contains the event's full name),
 * each with its campaigns, their status and the numbers contacted; totals count each campaign once.
 */
export function campaignCoverage(events: PlannerEvent[], campaigns: OutreachCampaign[], kind: OutreachCampaign["kind"], sends: OutreachSend[] = []) {
  const mine = campaigns.filter((c) => c.kind === kind);
  const sentBy = new Map<string, number>();
  for (const s of sends) sentBy.set(s.campaignId, (sentBy.get(s.campaignId) ?? 0) + 1);
  const rows = events.map((event) => {
    const lines: CampaignLine[] = campaignsForEvent(event, mine).map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status, owner: c.owner, people: c.members, sent: sentBy.get(c.id) ?? 0, confirmed: c.confirmed ?? 0 }));
    return { event, campaign: lines[0]?.name ?? "", campaigns: lines };
  });
  const covered = rows.filter((r) => r.campaign).length;
  const used = new Map(rows.flatMap((r) => r.campaigns).map((c) => [c.id, c]));
  const total = (of: (c: CampaignLine) => number) => [...used.values()].reduce((n, c) => n + of(c), 0);
  return { covered, total: rows.length, rate: rows.length ? covered / rows.length : null, people: total((c) => c.people), sent: total((c) => c.sent), rows };
}

/** One label with a completed count and a planned count. */
export interface SplitBar { label: string; completed: number; planned: number }
/** Events under each key they carry, completed against planned, largest total first. */
export function splitBars(completed: PlannerEvent[], planned: PlannerEvent[], keys: (e: PlannerEvent) => string[], value: (e: PlannerEvent) => number = () => 1): SplitBar[] {
  const map = new Map<string, SplitBar>();
  const add = (list: PlannerEvent[], side: "completed" | "planned") => {
    for (const e of list) for (const k of new Set(keys(e).map((v) => v.trim()).filter(Boolean))) {
      if (!map.has(k)) map.set(k, { label: k, completed: 0, planned: 0 });
      map.get(k)![side] += value(e);
    }
  };
  add(completed, "completed"); add(planned, "planned");
  return [...map.values()].sort((a, b) => b.completed + b.planned - (a.completed + a.planned) || a.label.localeCompare(b.label));
}

export const PRIORITY_ORDER = ["Needle Mover", "Nurture", "Back Burner"] as const;
/** Canonical DTC priority for a PortCo name ("" when it has none). */
export function portcoPriority(name: string, priorities: Record<string, string>): string {
  const key = name.trim().toLowerCase();
  const raw = Object.entries(priorities).find(([n]) => n.trim().toLowerCase() === key)?.[1] ?? "";
  return /needle/i.test(raw) ? "Needle Mover" : /nurtur/i.test(raw) ? "Nurture" : /back\s*burner/i.test(raw) ? "Back Burner" : "";
}
/** Distinct active PortCos tagged on the given events, counted per DTC priority (Needle Mover, Nurture, Back Burner, then no priority). */
export function portcosByPriority(events: PlannerEvent[], activeNames: string[], priorities: Record<string, string>): Bar[] {
  const active = new Map(activeNames.map((p) => [p.trim().toLowerCase(), p]));
  const tagged = new Set(events.flatMap((e) => (e.portcos ?? []).map((p) => p.trim().toLowerCase())).filter((k) => active.has(k)));
  const counts = new Map<string, number>();
  for (const k of tagged) { const p = portcoPriority(active.get(k) ?? k, priorities) || "No priority"; counts.set(p, (counts.get(p) ?? 0) + 1); }
  return [...PRIORITY_ORDER, "No priority"].filter((p) => counts.has(p)).map((label) => ({ label, value: counts.get(label) ?? 0 }));
}

/** Sum of a number per event under each key (e.g. attendees per partner or per city). */
export function sumBy(events: PlannerEvent[], key: (e: PlannerEvent) => string, value: (e: PlannerEvent) => number): Bar[] {
  const map = new Map<string, number>();
  for (const e of events) { const k = key(e).trim(); const v = value(e); if (k && v > 0) map.set(k, (map.get(k) ?? 0) + v); }
  return sortBars(map);
}

/** Events counted under each of the keys an event carries. */
export function countBy(events: PlannerEvent[], keys: (e: PlannerEvent) => string[]): Bar[] {
  return tally(events, keys);
}

/** Official PortCos named on none of the given events, A–Z. */
export function portcosWithoutEvents(events: PlannerEvent[], officialPortcos: string[]): string[] {
  const named = new Set(events.flatMap((e) => (e.portcos ?? []).map((p) => p.trim().toLowerCase())));
  return officialPortcos.filter((p) => p.trim() && !named.has(p.trim().toLowerCase())).sort((a, b) => a.localeCompare(b));
}

/** The PortCo list coverage is measured against: official names minus exited companies. */
export function activePortcos(officialPortcos: string[], exitedPortcos: string[]): string[] {
  const exited = new Set(exitedPortcos.map((p) => p.trim().toLowerCase()));
  return officialPortcos.filter((p) => !exited.has(p.trim().toLowerCase()));
}
