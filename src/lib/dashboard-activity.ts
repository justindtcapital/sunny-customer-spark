/**
 * Dashboard activity metrics for a scope of portfolio companies
 * (all / one lead investor / one company).
 *
 * Every count is available three ways:
 *   all  — everything on record
 *   ttm  — trailing twelve months
 *   t90  — trailing ninety days
 *
 * Plus a 12-month monthly series for the small activity charts.
 */

import type { Contact, PortfolioEvent } from "@/lib/types";
import { portCoKey } from "@/lib/portco-canonical";
import { parseToIsoDate } from "@/lib/sheet-date";
import { isSharedEmailDomain } from "@/lib/company-domains";

export interface Windowed {
  all: number;
  ttm: number;
  t90: number;
}

export interface MonthlyPoint {
  /** "Mar 25" */
  label: string;
  /** "2025-03" */
  month: string;
  introductions: number;
  interactions: number;
  events: number;
  connections: number;
  /** Workstreams whose most recent activity falls in the month. */
  workstreams: number;
  /** Go-to-market and business development activities, stacked in one chart. */
  gtm: number;
  bd: number;
}

/** The four PortDev charts. "activity" is GTM and BD activity together. */
export type ActivitySeries = "introductions" | "events" | "workstreams" | "activity";

/** A workstream in view, dated by its most recent activity. */
export interface ScopeWorkstream {
  companyKey: string;
  name: string;
  segment: string;
  status: string;
  priority: string;
  owner: string;
  lastActivity: string;
}

/** A logged GTM or BD activity. */
export interface ScopeTouch {
  track: "BD" | "GTM";
  companyKey: string;
  name: string;
  date?: string;
  owner?: string;
}

/** A portfolio company linked with an outside person in a reviewed note, tracking email or completed action. */
export interface ScopeIntroduction {
  companyKey: string;
  title: string;
  /** Outside person the company was introduced to, when the record names one. */
  person?: string;
  /** That person's company and website, when the CRM knows them. */
  company?: string;
  website?: string;
  /** What the note or email says about the introduction. */
  note?: string;
  /** YYYY-MM-DD */
  date: string;
}

/** One person, however the record spells them: full name, or first name with their company. */
export function introPersonKey(person: string | undefined, company?: string): string {
  const name = (person || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!name) return "";
  return name.includes(" ") || !company?.trim() ? name : `${name} @ ${portCoKey(company)}`;
}

const compact = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * True when the person is not a network contact for this portfolio company: they work
 * at the company itself ("IOTech Systems" for IOTech) or at Dell Technologies Capital.
 */
export function isOwnCompany(companyKey: string, company: string | undefined, emailDomain = ""): boolean {
  const key = compact(companyKey);
  if (!key) return false;
  const co = compact(company || "");
  if (co && (co === key || /^(delltechnologiescapital|delltechcapital|dtc|dtcapital)$/.test(co))) return true;
  if (co.length >= 4 && key.length >= 4 && (co.startsWith(key) || key.startsWith(co))) return true;
  const label = compact(emailDomain.trim().split(".")[0] || "");
  return !!label && !isSharedEmailDomain(emailDomain) && (label === key || (label.length >= 4 && key.length >= 4 && (label.startsWith(key) || key.startsWith(label))));
}

/** Who a portfolio company was introduced to. */
export interface IntroParty {
  person: string;
  company: string;
  website: string;
  /** Where it was recorded, or what the record says. */
  note: string;
}

/** One counted record: behind a bar in the monthly charts, or outside the 12 charted months. */
export interface ActivityDetail {
  series: ActivitySeries;
  /** "2025-03" — the bar this record is counted in ("" when undated). */
  month: string;
  /** YYYY-MM-DD ("" when undated) */
  date: string;
  title: string;
  sub: string;
  /** Portfolio company the record belongs to, when there is one. */
  companyKey?: string;
  /** GTM or BD, for workstreams and activities. */
  track?: string;
  owner?: string;
  /** Workstream priority. */
  priority?: string;
  /** Introductions only: who the company was introduced to. */
  intro?: IntroParty;
  /** Events only: every portfolio company in view that took part. */
  companyKeys?: string[];
  /** Events only: recorded attendee count, when there is one. */
  attendees?: number;
}

export type ActivityDetailSort = "newest" | "portco";
export type TrackFilter = "all" | "BD" | "GTM";

/** Keeps only business development or only go-to-market records. */
export function filterByTrack(items: ActivityDetail[], track: TrackFilter): ActivityDetail[] {
  return track === "all" ? items : items.filter((d) => (d.track || "").toUpperCase() === track);
}

export interface CompanyGroup {
  companyKey: string;
  name: string;
  items: ActivityDetail[];
}

/** Records under their portfolio company, companies A to Z, each company's records in the order given. */
export function groupByCompany(items: ActivityDetail[], nameOf: (companyKey: string) => string): CompanyGroup[] {
  const groups = new Map<string, CompanyGroup>();
  for (const d of items) {
    const key = d.companyKey || "";
    const g = groups.get(key) ?? { companyKey: key, name: key ? nameOf(key) : "No company", items: [] };
    g.items.push(d);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.companyKey ? 0 : 1) - (b.companyKey ? 0 : 1) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Height of one bar. */
export function seriesCount(point: MonthlyPoint, series: ActivitySeries): number {
  return series === "activity" ? point.gtm + point.bd : point[series];
}

/** 90-day, 12-month and all-time totals for one chart. */
export function seriesWindow(a: ScopeActivity, series: ActivitySeries): Windowed {
  if (series !== "activity") return a[series];
  return { all: a.gtm.all + a.bd.all, ttm: a.gtm.ttm + a.bd.ttm, t90: a.gtm.t90 + a.bd.t90 };
}

/** Records for one chart, optionally one month, newest first. */
export function activityDetails(details: ActivityDetail[], series: ActivitySeries, month: string | null): ActivityDetail[] {
  return details
    .filter((d) => d.series === series && (!month || d.month === month))
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

/** A single month ("2026-12") or a rolling window. */
export type ActivityPeriod = string;
const isWindow = (p: ActivityPeriod): p is keyof Windowed => p === "t90" || p === "ttm" || p === "all";

/** The number shown for one chart over a month or a window. */
export function periodCount(a: ScopeActivity, series: ActivitySeries, period: ActivityPeriod): number {
  if (isWindow(period)) return seriesWindow(a, series)[period];
  const point = a.monthly.find((m) => m.month === period);
  return point ? seriesCount(point, series) : 0;
}

/** The records behind that number, newest first (undated last). */
export function periodDetails(a: ScopeActivity, series: ActivitySeries, period: ActivityPeriod): ActivityDetail[] {
  if (!isWindow(period)) return activityDetails(a.details, series, period);
  const from = period === "all" ? "" : a.from[period];
  return activityDetails([...a.details, ...a.older], series, null).filter((d) => !from || (!!d.date && d.date >= from));
}

/** Charted months a period covers, for highlighting bars. */
export function periodMonths(a: ScopeActivity, period: ActivityPeriod): Set<string> {
  const months = a.monthly.map((m) => m.month);
  if (!isWindow(period)) return new Set(months.filter((m) => m === period));
  return new Set(period === "t90" ? months.filter((m) => m >= a.from.t90.slice(0, 7)) : months);
}

export interface ScopeActivity {
  introductions: Windowed;
  connections: Windowed;
  interactions: Windowed;
  events: Windowed;
  /** Counted by most recent activity; "all" is every workstream in view, dated or not. */
  workstreams: Windowed;
  gtm: Windowed;
  bd: Windowed;
  monthly: MonthlyPoint[];
  /** Every record counted in `monthly`, so each bar can list what is behind it. */
  details: ActivityDetail[];
  /** Counted records outside the 12 charted months (earlier, later or undated), for the window lists. */
  older: ActivityDetail[];
  /** First day (YYYY-MM-DD) inside the 90-day and 12-month windows. */
  from: { t90: string; ttm: string };
}

function ms(iso: string): number | null {
  const clean = parseToIsoDate(iso);
  if (!clean) return null;
  const t = Date.parse(`${clean}T12:00:00Z`);
  return Number.isFinite(t) ? t : null;
}

function emptyWindowed(): Windowed {
  return { all: 0, ttm: 0, t90: 0 };
}

function bump(w: Windowed, t: number | null, ttmFrom: number, t90From: number, by = 1) {
  w.all += by;
  if (t === null) return;
  if (t >= ttmFrom) w.ttm += by;
  if (t >= t90From) w.t90 += by;
}

function monthKey(t: number): string {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(year: number, month0: number): string {
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${names[month0]} ${String(year).slice(2)}`;
}

export function computeScopeActivity(
  keys: Set<string>,
  contacts: Contact[],
  eventsByPortco: Record<string, PortfolioEvent[]>,
  now: Date = new Date(),
  portdev: { workstreams?: ScopeWorkstream[]; touches?: ScopeTouch[]; introductions?: ScopeIntroduction[] } = {},
): ScopeActivity {
  const nowMs = now.getTime();
  const ttmFrom = nowMs - 365 * 24 * 3600 * 1000;
  const t90From = nowMs - 90 * 24 * 3600 * 1000;

  const introductions = emptyWindowed();
  /** Every time a company in view and an outside person are linked; the first per pair is the introduction. */
  const links: { companyKey: string; personKey: string; t: number | null; counts: boolean; title: string; sub: string; intro: IntroParty }[] = [];
  const connections = emptyWindowed();
  const interactions = emptyWindowed();
  const events = emptyWindowed();
  const workstreams = emptyWindowed();
  const gtm = emptyWindowed();
  const bd = emptyWindowed();

  // 12 rolling months, oldest first.
  const buckets = new Map<string, MonthlyPoint>();
  const order: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    order.push(key);
    buckets.set(key, {
      month: key,
      label: monthLabel(d.getUTCFullYear(), d.getUTCMonth()),
      introductions: 0,
      interactions: 0,
      events: 0,
      connections: 0,
      workstreams: 0,
      gtm: 0,
      bd: 0,
    });
  }
  const details: ActivityDetail[] = [];
  const older: ActivityDetail[] = [];
  // A record is dated at noon, so the first day inside a window is the first whose noon is not before it.
  const firstDay = (fromMs: number) => new Date(Math.ceil((fromMs - 43_200_000) / 86_400_000) * 86_400_000).toISOString().slice(0, 10);
  type Counted = "introductions" | "connections" | "interactions" | "events" | "workstreams" | "gtm" | "bd";
  const addMonthly = (
    t: number | null, field: Counted, title: string, sub: string, companyKey?: string,
    extra: Pick<ActivityDetail, "track" | "owner" | "priority" | "intro" | "companyKeys" | "attendees"> = {},
  ) => {
    const b = t === null ? undefined : buckets.get(monthKey(t));
    if (b) b[field] += 1;
    // Connections and interactions are still counted for other pages but have no chart here.
    if (field === "connections" || field === "interactions") return;
    (b ? details : older).push({
      series: field === "gtm" || field === "bd" ? "activity" : field,
      month: t === null ? "" : monthKey(t), date: t === null ? "" : new Date(t).toISOString().slice(0, 10),
      title: title.trim() || "Unnamed", sub: sub.trim(), ...(companyKey ? { companyKey } : {}), ...extra,
    });
  };

  for (const c of contacts) {
    const engagements = (c.portCoEngagements || []).filter((e) =>
      keys.has(portCoKey(e.portco || "")),
    );
    const legacyIntros = (c.portCoIntros || [])
      .map((n) => portCoKey(n))
      .filter((k) => keys.has(k));

    if (engagements.length === 0 && legacyIntros.length === 0) continue;

    // Connection: dated by the earliest touch we know about for this scope.
    const touchTimes = engagements
      .map((e) => ms(e.date || ""))
      .filter((t): t is number => t !== null);
    const firstTouch = touchTimes.length
      ? Math.min(...touchTimes)
      : ms(c.dateAdded || "") ?? null;
    bump(connections, firstTouch, ttmFrom, t90From);
    const portcos = [...new Set(engagements.map((e) => (e.portco || "").trim()).filter(Boolean))];
    const mainKey = engagements[0] ? portCoKey(engagements[0].portco || "") : legacyIntros[0];
    const who = [c.title, c.company].map((v) => (v || "").trim()).filter(Boolean).join(", ");
    addMonthly(firstTouch, "connections", c.name || "", [who, portcos.length ? `connected to ${portcos.join(", ")}` : ""].filter(Boolean).join(" · "), mainKey);

    const mail = (c.email || "").split("@")[1]?.trim().toLowerCase() || "";
    const party: IntroParty = { person: (c.name || "").trim(), company: (c.company || "").trim(), website: isSharedEmailDomain(mail) ? "" : mail, note: "" };
    const personKey = introPersonKey(c.name) || (c.email || "").trim().toLowerCase();
    if (engagements.length > 0) {
      for (const e of engagements) {
        const key = portCoKey(e.portco || "");
        // Someone at the portfolio company itself was never introduced to it.
        if (isOwnCompany(key, c.company, mail)) continue;
        const sources = (e.sources || []).map((s) => String(s).toLowerCase());
        // Being at the same event is not a connection; events have their own chart.
        if (sources.length > 0 && sources.every((s) => s.includes("event exposure"))) continue;
        links.push({
          companyKey: key, personKey, t: ms(e.date || ""), counts: sources.some((s) => s.includes("introduction")),
          title: c.name || "", sub: [(c.company || "").trim(), `introduced to ${(e.portco || "").trim()}`].filter(Boolean).join(" · "), intro: party,
        });
      }
    } else {
      for (const k of legacyIntros) {
        if (isOwnCompany(k, c.company, mail)) continue;
        links.push({ companyKey: k, personKey, t: null, counts: true, title: c.name || "", sub: (c.company || "").trim(), intro: party });
      }
    }

    for (const i of c.interactions || []) {
      const t = ms(i.date || "");
      bump(interactions, t, ttmFrom, t90From);
      addMonthly(t, "interactions", c.name || "", [i.type, (i.summary || "").replace(/\s+/g, " ").trim().slice(0, 140)].filter(Boolean).join(" · "), mainKey);
    }
  }

  // Events: distinct event name per scope, dated from the Asana event row.
  const seenEvents = new Map<string, { t: number | null; name: string; keys: string[]; attendees: number }>();
  for (const key of keys) {
    for (const e of eventsByPortco[key] || []) {
      const name = (e.name || "").trim().toLowerCase();
      if (!name) continue;
      const t = ms(e.date || "");
      const prev = seenEvents.get(name);
      if (prev === undefined) seenEvents.set(name, { t, name: (e.name || "").trim(), keys: [key], attendees: e.attendees || 0 });
      else {
        prev.attendees = Math.max(prev.attendees, e.attendees || 0);
        if (!prev.keys.includes(key)) prev.keys.push(key);
        if (t !== null && (prev.t === null || t < prev.t)) prev.t = t;
      }
    }
  }
  for (const e of seenEvents.values()) {
    bump(events, e.t, ttmFrom, t90From);
    addMonthly(e.t, "events", e.name, e.keys.length === 1 ? "" : `${e.keys.length} portfolio companies`, e.keys[0], {
      companyKeys: e.keys, ...(e.attendees ? { attendees: e.attendees } : {}),
    });
  }

  const parts = (...v: (string | undefined)[]) => v.map((x) => (x || "").trim()).filter(Boolean);
  for (const w of portdev.workstreams || []) {
    if (!keys.has(w.companyKey)) continue;
    const t = ms(w.lastActivity || "");
    bump(workstreams, t, ttmFrom, t90From);
    const [track] = parts(w.segment === "Other" ? "" : w.segment);
    const [owner] = parts(w.owner);
    const [priority] = parts(w.priority);
    addMonthly(t, "workstreams", w.name, parts(track, w.status, priority, owner).join(" · "), w.companyKey, {
      ...(track ? { track } : {}), ...(owner ? { owner } : {}), ...(priority ? { priority } : {}),
    });
  }
  // Saved records linking a company with an outside person join the register's links.
  for (const i of portdev.introductions || []) {
    if (!keys.has(i.companyKey) || isOwnCompany(i.companyKey, i.company)) continue;
    links.push({
      companyKey: i.companyKey, personKey: introPersonKey(i.person, i.company) || (i.company ? `@ ${portCoKey(i.company)}` : ""), t: ms(i.date),
      counts: true,
      title: i.title || i.person || "Introduction", sub: parts(i.person, "recorded in Venture Pulse").join(" · "),
      intro: { person: (i.person || "").trim(), company: (i.company || "").trim(), website: (i.website || "").trim(), note: (i.note || i.title || "").trim() },
    });
  }
  // The first time a company and a person are linked is the introduction; everything
  // after is follow-on activity. Undated links are the oldest on record.
  links.sort((a, b) => (a.t ?? -Infinity) - (b.t ?? -Infinity) || Number(!a.personKey) - Number(!b.personKey) || Number(b.counts) - Number(a.counts));
  const linked = new Set<string>();
  // "Ashlyn" and "Ashlyn Lackey" on the same company are one person.
  const firstNames = new Map<string, Set<string>>();
  const samePerson = (companyKey: string, personKey: string): boolean => {
    if (linked.has(`${companyKey}|${personKey}`)) return true;
    const name = personKey.split(" @ ")[0] || "";
    const first = name.split(" ")[0] || "";
    const known = firstNames.get(`${companyKey}|${first}`);
    if (!first || personKey.startsWith("@")) return false;
    const match = !!known && (!name.includes(" ") || [...known].some((k) => !k.includes(" ")));
    firstNames.set(`${companyKey}|${first}`, (known || new Set()).add(name));
    return match;
  };
  const introDays = new Set<string>();
  for (const l of links) {
    const day = l.t === null ? "" : new Date(l.t).toISOString().slice(0, 10);
    if (l.personKey) {
      const known = samePerson(l.companyKey, l.personKey);
      linked.add(`${l.companyKey}|${l.personKey}`);
      if (known) continue;
      // An older activity log entry shows they already knew each other, without being an introduction.
      if (!l.counts) continue;
    } else if (introDays.has(`${l.companyKey}|${day}`)) {
      // A described introduction naming nobody adds nothing when that company already has one that day.
      continue;
    }
    introDays.add(`${l.companyKey}|${day}`);
    bump(introductions, l.t, ttmFrom, t90From);
    addMonthly(l.t, "introductions", l.title, l.sub, l.companyKey, { intro: l.intro });
  }
  for (const a of portdev.touches || []) {
    if (!keys.has(a.companyKey)) continue;
    const t = ms(a.date || "");
    const isGtm = a.track === "GTM";
    bump(isGtm ? gtm : bd, t, ttmFrom, t90From);
    const [owner] = parts(a.owner);
    addMonthly(t, isGtm ? "gtm" : "bd", a.name || "Untitled activity", parts(a.track, owner).join(" · "), a.companyKey, {
      track: a.track, ...(owner ? { owner } : {}),
    });
  }

  return {
    introductions,
    connections,
    interactions,
    events,
    workstreams,
    gtm,
    bd,
    monthly: order.map((k) => buckets.get(k)!),
    details,
    older,
    from: { t90: firstDay(t90From), ttm: firstDay(ttmFrom) },
  };
}
