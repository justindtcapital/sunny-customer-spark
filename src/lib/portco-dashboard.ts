/**
 * PortCo dashboard — pure helpers for the left-hand filters, the KPI pane and the
 * workstream column. Everything is computed from the same profile rows and workstreams
 * the page already loads, so counts match the chart and stay testable.
 */
import { priorityRank } from "./action-owners";
import { DELL_LEVERAGE_CATEGORY } from "./dell-leverage";
import { INVESTMENT_PHASES } from "./portco-investment";
import { cleanPriority, type MatrixPoint } from "./portco-matrix";
import { sellInStatusFrom } from "./sell-in-status";
import { sellWithDellStatusFrom } from "./sell-with-dell-status";
import { isWorkstreamCompleted, workstreamBarStatus, type Workstream } from "./workstream-parse";

/** Multi-select filters; an empty list means "all". */
export interface PortcoFacets {
  phases: string[];
  roundYears: string[];
  originalYears: string[];
  investors: string[];
  domains: string[];
  priorities: string[];
}
export const EMPTY_FACETS: PortcoFacets = { phases: [], roundYears: [], originalYears: [], investors: [], domains: [], priorities: [] };

/** Always left out of the PortCo dashboard: exited companies are not reported on there. */
export const DEFAULT_EXCLUSIONS: PortcoFacets = { ...EMPTY_FACETS, phases: ["Exited"], priorities: ["Exited"] };

/** Click order for a three-way choice: empty → ticked → excluded → empty. */
export type FacetState = "off" | "on" | "excluded";
export function nextFacetState(state: FacetState): FacetState {
  return state === "off" ? "on" : state === "on" ? "excluded" : "off";
}

export interface FacetOption { value: string; count: number }

type FacetPoint = Pick<MatrixPoint, "key" | "stage" | "investor" | "sectors" | "priority">;
type Fields = Record<string, string>;

/** Saved dates are ISO; anything else has no year rather than a guessed one. */
function yearOf(raw: string | undefined): string {
  return /^(\d{4})-\d{2}-\d{2}$/.exec((raw || "").trim())?.[1] ?? "";
}

function facetValues(p: FacetPoint, fields: Fields): Record<keyof PortcoFacets, string[]> {
  const one = (v: string) => (v ? [v] : []);
  return {
    phases: one((p.stage || "").trim()),
    roundYears: one(yearOf(fields["Most Recent Round Date"])),
    originalYears: one(yearOf(fields["Original Investment Date"])),
    investors: one((p.investor || "").trim()),
    domains: p.sectors,
    priorities: one(cleanPriority(p.priority)),
  };
}

/**
 * A company matches when, for every filter with selections, it has at least one selected
 * value — and it carries none of the excluded values. Exclusion always wins.
 */
export function matchesFacets(p: FacetPoint, fields: Fields, facets: PortcoFacets, excluded: PortcoFacets = EMPTY_FACETS): boolean {
  const values = facetValues(p, fields);
  return (Object.keys(facets) as (keyof PortcoFacets)[]).every((k) => {
    if (values[k].some((v) => excluded[k].includes(v))) return false;
    const selected = facets[k];
    return selected.length === 0 || values[k].some((v) => selected.includes(v));
  });
}

export function sameFacets(a: PortcoFacets, b: PortcoFacets): boolean {
  return (Object.keys(a) as (keyof PortcoFacets)[]).every(
    (k) => a[k].length === b[k].length && a[k].every((v) => b[k].includes(v)),
  );
}

export function hasActiveFacets(facets: PortcoFacets): boolean {
  return Object.values(facets).some((v) => v.length > 0);
}

/** Needle Mover, then Nurture, then Back Burner; anything else after, Exited last. */
function priorityOrder(value: string): number {
  const i = [/needle/i, /nurture/i, /back[\s-]*burner/i].findIndex((re) => re.test(value));
  return value === "Exited" ? 9 : i < 0 ? 3 : i;
}

/** Choices that exist in the data, with how many companies carry each. */
export function facetOptions(points: FacetPoint[], fieldsByKey: Record<string, Fields>): Record<keyof PortcoFacets, FacetOption[]> {
  const counts: Record<keyof PortcoFacets, Map<string, number>> = {
    phases: new Map(), roundYears: new Map(), originalYears: new Map(), investors: new Map(), domains: new Map(), priorities: new Map(),
  };
  for (const p of points) {
    const values = facetValues(p, fieldsByKey[p.key] || {});
    for (const k of Object.keys(counts) as (keyof PortcoFacets)[]) {
      for (const v of new Set(values[k])) counts[k].set(v, (counts[k].get(v) ?? 0) + 1);
    }
  }
  const list = (k: keyof PortcoFacets, sort: (a: string, b: string) => number): FacetOption[] =>
    [...counts[k].entries()].map(([value, count]) => ({ value, count })).sort((a, b) => sort(a.value, b.value));
  const az = (a: string, b: string) => a.localeCompare(b);
  const newest = (a: string, b: string) => b.localeCompare(a);
  const phaseOrder = (v: string) => {
    const i = (INVESTMENT_PHASES as readonly string[]).indexOf(v);
    return i < 0 ? INVESTMENT_PHASES.length : i;
  };
  return {
    phases: list("phases", (a, b) => phaseOrder(a) - phaseOrder(b) || az(a, b)),
    roundYears: list("roundYears", newest),
    originalYears: list("originalYears", newest),
    investors: list("investors", az),
    domains: list("domains", az),
    priorities: list("priorities", (a, b) => priorityOrder(a) - priorityOrder(b) || az(a, b)),
  };
}

// ─── Workstream measures ────────────────────────────────────────────

type WsStatus = Pick<Workstream, "completed" | "workstreamStatus" | "noSuccess">;

/** Open work: not completed and not closed as No Success. */
export function isActiveWorkstream(w: WsStatus): boolean {
  return !isWorkstreamCompleted(w) && !w.noSuccess && !/^no success$/i.test((w.workstreamStatus || "").trim());
}

/** A workstream counts as a Dell workstream when it carries a Sell-In or Sell With Dell status, or the Dell Leverage category. */
export function isDellWorkstream(w: Pick<Workstream, "sellInStatus" | "maturity" | "gtmMaturity" | "category">): boolean {
  return Boolean(
    sellInStatusFrom(w.sellInStatus || "").trim() ||
      sellWithDellStatusFrom(w.maturity || "").trim() ||
      sellWithDellStatusFrom(w.gtmMaturity || "").trim() ||
      (w.category || "").trim() === DELL_LEVERAGE_CATEGORY,
  );
}

export interface PortcoKpis {
  companies: number;
  activeWorkstreams: number;
  completedWorkstreams: number;
  /** Active workstreams with a Dell motion. */
  dellWorkstreams: number;
  activeBySegment: { GTM: number; BD: number; Other: number };
  /** Active workstreams by status, most common first. */
  statusCounts: [string, number][];
  /** Companies with at least one active workstream. */
  covered: number;
  /** Companies in view with no active workstream, A–Z. */
  whiteSpace: { key: string; name: string }[];
}

type KpiWorkstream = WsStatus & Pick<Workstream, "companyKey" | "segment" | "sellInStatus" | "maturity" | "gtmMaturity" | "category">;

export function portcoKpis(points: Pick<MatrixPoint, "key" | "name" | "priority">[], workstreams: KpiWorkstream[]): PortcoKpis {
  const keys = new Set(points.map((p) => p.key));
  const inView = workstreams.filter((w) => keys.has(w.companyKey));
  const active = inView.filter(isActiveWorkstream);
  const coveredKeys = new Set(active.map((w) => w.companyKey));
  const statuses = new Map<string, number>();
  for (const w of active) {
    const s = workstreamBarStatus(w);
    statuses.set(s, (statuses.get(s) ?? 0) + 1);
  }
  const seg = { GTM: 0, BD: 0, Other: 0 };
  for (const w of active) seg[w.segment] += 1;
  return {
    companies: points.length,
    activeWorkstreams: active.length,
    completedWorkstreams: inView.filter((w) => isWorkstreamCompleted(w)).length,
    dellWorkstreams: active.filter(isDellWorkstream).length,
    activeBySegment: seg,
    statusCounts: [...statuses.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    covered: coveredKeys.size,
    whiteSpace: points
      .filter((p) => !coveredKeys.has(p.key))
      .map((p) => ({ key: p.key, name: p.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ─── PortDev coverage ───────────────────────────────────────────────

export interface CoverageRate {
  /** Companies in view with at least one dated record in the window. */
  covered: number;
  /** covered / companies in view, or null when no companies are in view. */
  rate: number | null;
}
export interface PortdevCoverage {
  companies: number;
  bd: CoverageRate;
  gtm: CoverageRate;
  events: CoverageRate;
}

const DAY_MS = 24 * 3600 * 1000;

/**
 * Share of the companies in view with BD activity, GTM activity, or an event dated in
 * the trailing 12 months. Undated and future-dated records never count.
 */
export function portdevCoverage(
  keys: Set<string>,
  activities: { track: "BD" | "GTM"; date?: string; companyKey: string }[],
  eventsByCompany: Record<string, { date: string }[]>,
  now: number = Date.now(),
): PortdevCoverage {
  const from = now - 365 * DAY_MS;
  const inWindow = (iso?: string) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) && t >= from && t <= now;
  };
  const bd = new Set<string>();
  const gtm = new Set<string>();
  for (const a of activities) {
    if (keys.has(a.companyKey) && inWindow(a.date)) (a.track === "GTM" ? gtm : bd).add(a.companyKey);
  }
  let events = 0;
  for (const key of keys) if ((eventsByCompany[key] || []).some((e) => inWindow(e.date))) events += 1;
  const rate = (covered: number): CoverageRate => ({ covered, rate: keys.size ? covered / keys.size : null });
  return { companies: keys.size, bd: rate(bd.size), gtm: rate(gtm.size), events: rate(events) };
}

// ─── Workstream ordering ────────────────────────────────────────────

export type WorkstreamSort = "priority" | "status" | "company";

/** Furthest-along open work first; closed work (No Success, Completed) last. */
export function statusRank(w: WsStatus): number {
  const s = workstreamBarStatus(w);
  if (s === "Completed") return 9;
  if (w.noSuccess || /no success/i.test(s)) return 8;
  if (/working|progress|active/i.test(s)) return 0;
  if (/early/i.test(s)) return 1;
  if (/stall|block|hold/i.test(s)) return 2;
  if (s === "Not set") return 6;
  return 4;
}

export function sortWorkstreams<T extends WsStatus & Pick<Workstream, "workstreamPriority" | "company" | "name">>(ws: T[], sort: WorkstreamSort): T[] {
  const pr = (w: T) => priorityRank(w.workstreamPriority);
  const co = (a: T, b: T) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name);
  const by: Record<WorkstreamSort, (a: T, b: T) => number> = {
    priority: (a, b) => pr(a) - pr(b) || statusRank(a) - statusRank(b) || co(a, b),
    status: (a, b) => statusRank(a) - statusRank(b) || pr(a) - pr(b) || co(a, b),
    company: (a, b) => co(a, b) || pr(a) - pr(b),
  };
  return [...ws].sort(by[sort]);
}
