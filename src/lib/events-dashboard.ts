// Events dashboard: pure aggregation over Event Planner rows (no I/O).
import { PLANNER_CATEGORIES, canonicalSubcategory, plannerCategories, type PlannerAttendee, type PlannerEvent, type PlannerPartnerCategory, type PlannerSubcategory } from "@/lib/event-planner";
import { canonicalOwnerName } from "@/lib/user-ownership";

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

/** Flat rows for charts built with V.I.C. (fields match CHART_DATASETS.events). */
export function eventChartRecords(events: PlannerEvent[], attendees: PlannerAttendee[], types: PlannerSubcategory[] = EVENT_TYPES) {
  const byEvent = new Map<string, Set<string>>();
  for (const a of attendees) {
    const who = (a.email || a.name || "").trim().toLowerCase();
    if (!who) continue;
    if (!byEvent.has(a.eventUrid)) byEvent.set(a.eventUrid, new Set());
    byEvent.get(a.eventUrid)!.add(who);
  }
  return events.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.start || "")).map((e) => ({
    _date: e.start,
    month: e.start.slice(0, 7),
    year: e.start.slice(0, 4),
    type: eventType(e, types),
    category: e.category || "",
    city: eventCity(e.location),
    domain: e.sectors,
    portco: e.portcos,
    partner: e.partners,
    status: e.dtcStatus || e.status || "",
    owner: canonicalOwnerName(e.owner) || "",
    format: e.format || "",
    attendees: byEvent.get(e.urid)?.size ?? 0,
  }));
}

// ── Broad view: three categories × firm/pipeline status ─────────────
import { BRIEFINGS as _BRIEFINGS, DTC_LED as _DTC_LED, PARTNER_LED as _PARTNER_LED, dtcStatusOf as _dtcStatusOf } from "@/lib/event-planner";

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
/** Series key for events outside the highlighted tile (drawn dimmed). */
export const dimKey = (key: string) => `${key} · other`;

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

/** Stacked monthly counts for the rolling window centred on today; with `relevant`, other events count under dimmed series. */
export function monthlyByBroadRolling(events: PlannerEvent[], today: string, relevant?: (e: PlannerEvent) => boolean): MonthRow[] {
  const months = rollingMonths(today);
  const rows: MonthRow[] = months.map((m, index) => {
    const row: MonthRow = { month: m.label, index, total: 0, key: m.key, year: m.year };
    for (const c of BROAD_CATEGORIES) for (const k of [c.label, pipelineKey(c.label)]) { row[k] = 0; row[dimKey(k)] = 0; }
    return row;
  });
  const rowByKey = new Map(rows.map((row) => [row.key, row]));
  for (const event of events) {
    const monthKey = eventMonthKey(event);
    if (!monthKey) continue;
    const row = rowByKey.get(monthKey);
    if (!row) continue;
    const label = broadCategory(event);
    const base = PIPELINE_STATUSES.includes(_dtcStatusOf(event, today)) ? pipelineKey(label) : label;
    const statusKey = relevant && !relevant(event) ? dimKey(base) : base;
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
  /** Events still ahead (today or later) inside the window, by DTC status. */
  planning: { confirmed: number; considering: number; potential: number; total: number };
  /** Official PortCos named on at least one event in the window. */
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
  /** Larger of the typed attendee number and the people listed. */
  const headcount = (e: Pick<PlannerEvent, "urid" | "networkCount">) => Math.max(e.networkCount || 0, came.get(e.urid)?.size ?? 0);
  return { all, came, attended, headcount };
}

/** The dashboard's event sets: completed in the past months, completed in the six months before, and still ahead (not declined). */
export function eventWindows(events: PlannerEvent[], today: string) {
  const months = rollingMonths(today);
  const windowKeys = new Set(months.map((m) => m.key));
  const pastKeys = new Set(months.slice(0, 7).map((m) => m.key));
  const priorKeys = new Set(rollingMonths(`${months[0]?.key ?? today.slice(0, 7)}-01`).slice(0, 6).map((m) => m.key));
  const completed = events.filter((e) => _dtcStatusOf(e, today) === "Completed");
  return {
    past: completed.filter((e) => pastKeys.has(eventMonthKey(e) ?? "")),
    prior: completed.filter((e) => priorKeys.has(eventMonthKey(e) ?? "")),
    ahead: events.filter((e) => windowKeys.has(eventMonthKey(e) ?? "") && (e.end || e.start) >= today && _dtcStatusOf(e, today) !== "Declined"),
  };
}

/** Headline numbers for the Events dashboard; events are already narrowed to the chosen categories. */
export function eventKeyMetrics(events: PlannerEvent[], attendees: PlannerAttendee[], today: string, officialPortcos: string[] = []): EventKeyMetrics {
  const { all, attended, headcount } = attendeeIndex(attendees);
  const { past, prior, ahead } = eventWindows(events, today);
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
  const pastSet = named(past), upcomingSet = named(ahead);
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
    planning: { confirmed, considering, potential, total: confirmed + considering + potential },
    coverage: { covered, total: official.size, rate: official.size ? covered / official.size : null, past: pastSet.size, upcoming: upcomingSet.size },
    attendeeGrowth: { recent: recentAvg, prior: priorAvg, rate: recentAvg != null && priorAvg ? (recentAvg - priorAvg) / priorAvg : null },
    conversion: { attended: attendedRows, invited: invitedRows, rate: invitedRows ? attendedRows / invitedRows : null },
  };
}

// ── Tile views: one tile per topic, each opening its own detail charts ──
export const EVENT_VIEWS = ["completed", "partners", "portcos", "attendees", "planning", "followup"] as const;
export type EventView = (typeof EVENT_VIEWS)[number];
/** The view named in the link, or the first tile when the link names none (or an unknown one). */
export const eventViewOf = (raw: unknown): EventView => EVENT_VIEWS.find((v) => v === raw) ?? "completed";

/** A logged Event Actions Register entry, reduced to what the dashboard counts. */
export interface EventFollowUp { eventUrid: string; date: string; followUp: boolean }

export const hasPartner = (e: Pick<PlannerEvent, "partners">) => !!e.partners?.[0]?.trim();

/** An event counts as followed up once an action is logged on or after its start date (undated entries count). */
export function followedUpEvents(events: PlannerEvent[], actions: EventFollowUp[]): Set<string> {
  const start = new Map(events.map((e) => [e.urid, e.start || ""]));
  const out = new Set<string>();
  for (const a of actions) {
    const s = start.get(a.eventUrid);
    if (s !== undefined && (!a.date || a.date >= s)) out.add(a.eventUrid);
  }
  return out;
}

/** Which events a tile is about; the monthly chart keeps these bright and dims the rest. */
export function eventViewRelevant(view: EventView, ctx: {
  today: string; officialPortcos: string[]; headcount: (e: PlannerEvent) => number; followed: Set<string>;
}): (e: PlannerEvent) => boolean {
  const official = new Set(ctx.officialPortcos.map((p) => p.trim().toLowerCase()).filter(Boolean));
  switch (view) {
    case "completed": return (e) => _dtcStatusOf(e, ctx.today) === "Completed";
    case "partners": return hasPartner;
    case "portcos": return (e) => (e.portcos ?? []).some((p) => official.has(p.trim().toLowerCase()));
    case "attendees": return (e) => ctx.headcount(e) > 0;
    case "planning": return (e) => (e.end || e.start) >= ctx.today && _dtcStatusOf(e, ctx.today) !== "Declined";
    case "followup": return (e) => ctx.followed.has(e.urid);
  }
}

/** Follow-up on completed events: which have a logged action, which do not, and how many actions each has. */
export function followUpSummary(past: PlannerEvent[], actions: EventFollowUp[]) {
  const followedIds = followedUpEvents(past, actions);
  const ids = new Set(past.map((e) => e.urid));
  const perEvent = new Map<string, number>();
  let scheduled = 0;
  for (const a of actions) {
    if (!followedIds.has(a.eventUrid) || !ids.has(a.eventUrid)) continue;
    perEvent.set(a.eventUrid, (perEvent.get(a.eventUrid) ?? 0) + 1);
    if (a.followUp) scheduled += 1;
  }
  const followed = past.filter((e) => followedIds.has(e.urid));
  return {
    followed,
    missing: past.filter((e) => !followedIds.has(e.urid)),
    rate: past.length ? followed.length / past.length : null,
    actions: [...perEvent.values()].reduce((a, b) => a + b, 0),
    scheduled,
    actionsPerEvent: followed.map((e) => ({ label: e.name, value: perEvent.get(e.urid) ?? 0 })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)),
  };
}

/** Attendees (not merely invited) on the given events, by Network / Prospect / Guest and by status, plus people at two or more of them. */
export function audienceBreakdown(events: PlannerEvent[], attendees: PlannerAttendee[]) {
  const ids = new Set(events.map((e) => e.urid));
  const kind = new Map<string, number>(), status = new Map<string, number>();
  const seen = new Set<string>();
  const person = new Map<string, { name: string; events: Set<string> }>();
  for (const a of attendees) {
    const id = who(a);
    if (!id || !ids.has(a.eventUrid) || seen.has(`${a.eventUrid}|${id}`)) continue;
    seen.add(`${a.eventUrid}|${id}`);
    status.set(a.status || "Not recorded", (status.get(a.status || "Not recorded") ?? 0) + 1);
    if (a.status === "Invited") continue;
    kind.set(a.kind || "Not recorded", (kind.get(a.kind || "Not recorded") ?? 0) + 1);
    if (!person.has(id)) person.set(id, { name: (a.name || a.email).trim(), events: new Set() });
    person.get(id)!.events.add(a.eventUrid);
  }
  const repeat = [...person.values()].filter((p) => p.events.size > 1).map((p) => ({ label: p.name, value: p.events.size }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return { perKind: sortBars(kind), perStatus: sortBars(status), repeat, people: person.size };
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
