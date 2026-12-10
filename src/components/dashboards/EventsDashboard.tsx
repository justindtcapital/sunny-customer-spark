import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { fetchEventFollowUpsFn } from "@/utils/event-actions.functions";
import { canonicalOwnerName } from "@/lib/user-ownership";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Maximize2 } from "lucide-react";
import { fetchPlannerFn } from "@/utils/event-planner.functions";
import { EVENT_TYPES, eventTypesFor, eventsInRollingScope, monthlyByBroadRolling, BROAD_CATEGORIES, DASHBOARD_STATUSES, pipelineKey, broadCategory, type MonthRow, type Bar as BarRow } from "@/lib/events-dashboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VicChartBuilder } from "@/components/dashboards/VicCharts";
import {
  activePortcos, eventChartRecords, eventKeyMetrics, attendeeIndex, audienceBreakdown, countBy, dimKey, eventCity, eventMonthKey, eventType,
  eventViewRelevant, eventWindows, followUpSummary, hasPartner, portcosWithoutEvents, sumBy, type EventView,
} from "@/lib/events-dashboard";
import type { PlannerEvent } from "@/lib/event-planner";
import { dtcStatusOf } from "@/lib/event-planner";
import { Checkbox } from "@/components/ui/checkbox";

const todayIso = () => new Date().toISOString().slice(0, 10);
const broadColor = (label: string) => `var(--planner-${BROAD_CATEGORIES.find((c) => c.label === label)?.color ?? "slate"})`;

export const plannerDashboardQuery = { queryKey: ["home-planner"], queryFn: () => fetchPlannerFn(), staleTime: 5 * 60_000 };

const typeColor = (name: string, types = EVENT_TYPES) => `var(--planner-${types.find((t) => t.name === name)?.color ?? "slate"})`;

/** 12-month stacked bars by broad category; pipeline (Considering/Potential) segments are faded and dashed. */
export function MonthlyEventBars({ rows, month, onMonth, compact = false, today, height }: {
  rows: MonthRow[]; month: number | null; onMonth?: (m: number | null) => void; compact?: boolean; today?: string; height?: number | `${number}%`;
}) {
  const currentMonth = today ? rows.find((row) => row.key === today.slice(0, 7))?.month : undefined;
  // Per category: highlighted firm, highlighted pipeline, then the dimmed "other" events of each.
  const series = BROAD_CATEGORIES.flatMap((c) => [
    { key: c.label, color: broadColor(c.label), pipeline: false, dim: false },
    { key: pipelineKey(c.label), color: broadColor(c.label), pipeline: true, dim: false },
    { key: dimKey(c.label), color: broadColor(c.label), pipeline: false, dim: true },
    { key: dimKey(pipelineKey(c.label)), color: broadColor(c.label), pipeline: true, dim: true },
  ]).filter((s) => rows.some((r) => (r[s.key] as number) > 0));
  return (
    <ResponsiveContainer width="100%" height={height ?? (compact ? 120 : 260)}>
      <BarChart data={rows} margin={{ top: 8, right: 8, left: compact ? -30 : -10, bottom: 0 }}
        onClick={(s) => { if (!onMonth || s?.activeTooltipIndex == null) return; const i = Number(s.activeTooltipIndex); onMonth(month === i ? null : i); }}>
        {!compact && <CartesianGrid vertical={false} stroke="var(--border)" />}
        <XAxis dataKey="month" tick={{ fontSize: compact ? 9 : 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
        <YAxis allowDecimals={false} tick={{ fontSize: compact ? 9 : 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} hide={compact} />
        {!compact && currentMonth && (
          <ReferenceLine
            x={currentMonth}
            stroke="var(--primary)"
            strokeWidth={1.5}
            strokeDasharray="4 3"
            label={{ value: "Today", position: "insideTop", fill: "var(--primary)", fontSize: 11, fontWeight: 600 }}
          />
        )}
        {!compact && <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} />}
        {series.map((t) => (
          <Bar key={t.key} dataKey={t.key} stackId="m" isAnimationActive={false} fill={t.color} stroke={t.pipeline ? t.color : undefined}
            strokeDasharray={t.pipeline ? "3 2" : undefined} strokeWidth={t.pipeline ? 1 : 0} strokeOpacity={t.dim ? 0.3 : 1} className={onMonth ? "cursor-pointer" : undefined}>
            {rows.map((r) => {
              const base = (t.pipeline ? 0.3 : 1) * (t.dim ? 0.22 : 1);
              return <Cell key={r.month} fillOpacity={month == null || month === r.index ? base : base * 0.25} />;
            })}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Legend for the broad chart: one swatch per category, plus a faded swatch for pipeline. With onSelect, each swatch is a button that shows only that category. */
export function BroadLegend({ rows, small = false, selected = null, onSelect }: {
  rows: MonthRow[]; small?: boolean; selected?: string | null; onSelect?: (label: string | null) => void;
}) {
  const used = BROAD_CATEGORIES.filter((c) => rows.some((r) => (r[c.label] as number) + (r[pipelineKey(c.label)] as number) > 0));
  const hasPipeline = rows.some((r) => BROAD_CATEGORIES.some((c) => (r[pipelineKey(c.label)] as number) > 0));
  const txt = small ? "text-[10px]" : "text-[11px]";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
      {used.map((c) => {
        const swatch = <><span className="h-2.5 w-2.5 rounded-sm" style={{ background: broadColor(c.label) }} />{c.label}</>;
        if (!onSelect) return <span key={c.label} className={`inline-flex items-center gap-1.5 ${txt} text-muted-foreground`}>{swatch}</span>;
        const on = selected === c.label;
        return (
          <button key={c.label} type="button" aria-pressed={on} onClick={() => onSelect(on ? null : c.label)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 ${txt} transition-colors ${on ? "border-foreground text-foreground font-medium" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"} ${selected && !on ? "opacity-50" : ""}`}>
            {swatch}
          </button>
        );
      })}
      {onSelect && selected && (
        <button type="button" onClick={() => onSelect(null)} className={`${txt} text-primary underline-offset-2 hover:underline`}>Show all</button>
      )}
      {hasPipeline && (
        <span className={`inline-flex items-center gap-1.5 ${txt} text-muted-foreground`}>
          <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-muted-foreground bg-muted" />Considering / Potential (faded)
        </span>
      )}
    </div>
  );
}

function BreakdownCard({ title, bars, colorFor, onExpand, limit = 8 }: {
  title: string; bars: BarRow[]; colorFor?: (label: string) => string; onExpand: () => void; limit?: number;
}) {
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-display text-sm font-semibold text-foreground">{title}</h3>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onExpand} aria-label={`Expand ${title}`}>
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>
        <BarList bars={bars.slice(0, limit)} colorFor={colorFor} />
        {bars.length > limit && <p className="text-[11px] text-muted-foreground mt-2">+{bars.length - limit} more — expand to see all</p>}
      </CardContent>
    </Card>
  );
}

function tallyBroad(events: { category: string }[]): BarRow[] {
  const m = new Map<string, number>();
  for (const e of events) { const l = broadCategory(e); m.set(l, (m.get(l) ?? 0) + 1); }
  return BROAD_CATEGORIES.filter((c) => m.has(c.label)).map((c) => ({ label: c.label, value: m.get(c.label)! }));
}

function BarList({ bars, colorFor }: { bars: BarRow[]; colorFor?: (label: string) => string }) {
  if (!bars.length) return <p className="text-xs text-muted-foreground py-6 text-center">No events in this period.</p>;
  const max = Math.max(...bars.map((b) => b.value));
  return (
    <ul className="space-y-1.5">
      {bars.map((b) => (
        <li key={b.label} className="grid grid-cols-[minmax(0,10rem)_1fr_2rem] items-center gap-2 text-xs">
          <span className="truncate text-foreground" title={b.label}>{b.label}</span>
          <span className="h-2.5 rounded-sm bg-muted overflow-hidden">
            <span className="block h-full rounded-sm" style={{ width: `${(b.value / max) * 100}%`, background: colorFor?.(b.label) ?? "var(--primary)" }} />
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{b.value}</span>
        </li>
      ))}
    </ul>
  );
}

const pct = (rate: number | null) => (rate == null ? "—" : `${Math.round(rate * 100)}%`);

const shortDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1]} ${Number(m[3])}, ’${m[1]!.slice(2)}` : "No date";
};

interface ListRow { id: string; primary: string; secondary?: string; right?: string }

function ListCard({ title, rows, empty }: { title: string; rows: ListRow[]; empty: string }) {
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-foreground">{title}</h3>
          <span className="text-[11px] tabular-nums text-muted-foreground">{rows.length}</span>
        </div>
        {rows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">{empty}</p> : (
          <ul className="max-h-64 divide-y divide-border overflow-y-auto pr-1">
            {rows.map((r) => (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate text-foreground" title={r.primary}>{r.primary}</span>
                  {r.secondary && <span className="block truncate text-[11px] text-muted-foreground">{r.secondary}</span>}
                </span>
                {r.right && <span className="shrink-0 text-[11px] text-muted-foreground">{r.right}</span>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function MetricTile({ label, value, hint, active, onClick }: { label: string; value: string | number; hint: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`flex min-w-0 flex-col rounded-lg border p-3 text-left transition-colors ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:border-foreground/40"}`}>
      <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="font-display text-2xl font-semibold leading-tight tabular-nums text-foreground">{value}</span>
      <span className="line-clamp-2 text-[11px] text-muted-foreground" title={hint}>{hint}</span>
    </button>
  );
}

type DetailCard =
  | { kind: "bars"; id: string; title: string; bars: BarRow[]; colorFor?: (l: string) => string }
  | { kind: "list"; id: string; title: string; rows: ListRow[]; empty: string };

const VIEW_LABELS: Record<EventView, string> = {
  completed: "Completed", partners: "Partners", portcos: "PortCo coverage", attendees: "Attendees", planning: "Planning", followup: "Follow-up",
};

export function EventsDashboard({ view, onView }: { view: EventView; onView: (view: EventView) => void }) {
  const { data, isLoading } = useQuery(plannerDashboardQuery);
  const fetchFollowUps = useServerFn(fetchEventFollowUpsFn);
  const followUps = useQuery({ queryKey: ["event-follow-ups"], queryFn: () => fetchFollowUps(), staleTime: 5 * 60_000 });
  const [today] = useState(todayIso);
  const [month, setMonth] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<string[]>([...DASHBOARD_STATUSES]);
  const toggleStatus = (st: string) => setStatuses((cur) => (cur.includes(st) ? cur.filter((x) => x !== st) : [...cur, st]));
  const attendees = data?.attendees ?? [];
  const official = useMemo(() => activePortcos(data?.officialPortcos ?? [], data?.exitedPortcos ?? []), [data?.officialPortcos, data?.exitedPortcos]);
  const inCategory = useMemo(() => (data?.events ?? []).filter((event) => !category || broadCategory(event) === category), [data?.events, category]);
  const statusEvents = useMemo(() => (data?.events ?? []).filter((event) => statuses.includes(dtcStatusOf(event, today))), [data?.events, statuses, today]);
  const events = useMemo(() => statusEvents.filter((event) => !category || broadCategory(event) === category), [statusEvents, category]);
  const types = useMemo(() => eventTypesFor(data?.partnerCategories ?? []), [data?.partnerCategories]);
  const colorOf = (name: string) => typeColor(name, types);
  const index = useMemo(() => attendeeIndex(attendees), [attendees]);
  const windows = useMemo(() => eventWindows(inCategory, today), [inCategory, today]);
  const follow = useMemo(() => followUpSummary(windows.past, followUps.data ?? []), [windows.past, followUps.data]);
  const relevant = useMemo(
    () => eventViewRelevant(view, { today, officialPortcos: official, headcount: index.headcount, followed: new Set(follow.followed.map((e) => e.urid)) }),
    [view, today, official, index, follow.followed],
  );
  const legendRows = useMemo(() => monthlyByBroadRolling(statusEvents, today), [statusEvents, today]);
  const rows = useMemo(() => monthlyByBroadRolling(events, today, relevant), [events, today, relevant]);
  const scoped = useMemo(() => eventsInRollingScope(events, today, month), [events, today, month]);
  const metrics = useMemo(() => eventKeyMetrics(inCategory, attendees, today, official), [inCategory, attendees, official, today]);
  const scopeLabel = month == null ? `${rows[0]?.month ?? ""} – ${rows[rows.length - 1]?.month ?? ""}` : rows[month]?.month ?? "Selected month";
  const chartRecords = useMemo(() => ({ events: eventChartRecords(events, attendees, types) }), [events, attendees, types]);
  const growth = metrics.attendeeGrowth;
  const growthValue = growth.rate == null ? "" : `${growth.rate >= 0 ? "+" : ""}${Math.round(growth.rate * 100)}% vs the six months before`;

  // Sets behind the tiles; a clicked month narrows the detail cards to that month.
  const monthKey = month == null ? null : rows[month]?.key ?? null;
  const inMonth = (list: PlannerEvent[]) => (monthKey ? list.filter((e) => eventMonthKey(e) === monthKey) : list);
  const partnerAll = [...windows.past, ...windows.ahead].filter(hasPartner);
  const partnerNames = new Set(partnerAll.map((e) => e.partners[0]!.trim()));
  const past = inMonth(windows.past), ahead = inMonth(windows.ahead), both = [...past, ...ahead];
  const byNewest = (a: PlannerEvent, b: PlannerEvent) => b.start.localeCompare(a.start);
  const bySoonest = (a: PlannerEvent, b: PlannerEvent) => a.start.localeCompare(b.start);
  const eventRow = (e: PlannerEvent, right?: string): ListRow => ({
    id: e.urid, primary: e.name, secondary: [shortDate(e.start), eventCity(e.location)].filter(Boolean).join(" · "), ...(right ? { right } : {}),
  });
  const in60 = new Date(Date.parse(`${today}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10);

  const details: Record<EventView, () => DetailCard[]> = {
    completed: () => [
      { kind: "bars", id: "category", title: "Completed per category", bars: tallyBroad(past), colorFor: broadColor },
      { kind: "bars", id: "type", title: "Completed per type", bars: countBy(past, (e) => [eventType(e, types)]), colorFor: colorOf },
      { kind: "bars", id: "city", title: "Completed per city", bars: countBy(past, (e) => [eventCity(e.location)]) },
      { kind: "bars", id: "domain", title: "Completed per domain", bars: countBy(past, (e) => e.sectors ?? []) },
      { kind: "list", id: "list", title: "Completed events", rows: [...past].sort(byNewest).map((e) => eventRow(e, broadCategory(e))), empty: "No completed events in this period." },
    ],
    partners: () => {
      const mine = both.filter(hasPartner);
      const partner = (e: PlannerEvent) => e.partners[0]?.trim() ?? "";
      return [
        { kind: "bars", id: "partner", title: "Events per partner", bars: countBy(mine, (e) => [partner(e)]) },
        { kind: "bars", id: "partner-attendees", title: "Attendees per partner (completed)", bars: sumBy(past.filter(hasPartner), partner, index.headcount) },
        { kind: "bars", id: "partner-category", title: "Partner events per category", bars: tallyBroad(mine), colorFor: broadColor },
        { kind: "bars", id: "partner-city", title: "Partner events per city", bars: countBy(mine, (e) => [eventCity(e.location)]) },
        { kind: "list", id: "partner-ahead", title: "Upcoming partner events", rows: ahead.filter(hasPartner).sort(bySoonest).map((e) => eventRow(e, partner(e))), empty: "No upcoming partner events in this period." },
      ];
    },
    portcos: () => {
      const officialSet = new Set(official.map((p) => p.toLowerCase()));
      const named = both.filter((e) => (e.portcos ?? []).some((p) => officialSet.has(p.trim().toLowerCase())));
      return [
        { kind: "bars", id: "portco", title: "Events per PortCo", bars: countBy(both, (e) => (e.portcos ?? []).filter((p) => officialSet.has(p.trim().toLowerCase()))) },
        { kind: "list", id: "portco-none", title: "Active PortCos with no events", rows: portcosWithoutEvents(both, official).map((p) => ({ id: p, primary: p })), empty: "Every active PortCo is on at least one event." },
        { kind: "bars", id: "portco-domain", title: "PortCo events per domain", bars: countBy(named, (e) => e.sectors ?? []) },
        { kind: "bars", id: "portco-category", title: "PortCo events per category", bars: tallyBroad(named), colorFor: broadColor },
        { kind: "bars", id: "portco-per-event", title: "PortCos per event", bars: named.map((e) => ({ label: e.name, value: e.portcos.length })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)) },
      ];
    },
    attendees: () => {
      const audience = audienceBreakdown(past, attendees);
      return [
        { kind: "bars", id: "attendees", title: "Attendees per event", bars: sumBy(past, (e) => e.name, index.headcount) },
        { kind: "bars", id: "audience", title: "Who came (listed people)", bars: audience.perKind },
        { kind: "bars", id: "attendee-status", title: "Invited, registered, attended", bars: audience.perStatus },
        { kind: "bars", id: "repeat", title: "People at two or more events", bars: audience.repeat },
        { kind: "bars", id: "attendee-city", title: "Attendees per city", bars: sumBy(past, (e) => eventCity(e.location), index.headcount) },
        { kind: "bars", id: "attendee-category", title: "Attendees per category", bars: sumBy(past, (e) => broadCategory(e), index.headcount), colorFor: broadColor },
      ];
    },
    planning: () => {
      const tentative = ahead.filter((e) => dtcStatusOf(e, today) !== "Confirmed");
      return [
        { kind: "bars", id: "plan-status", title: "Upcoming per status", bars: countBy(ahead, (e) => [dtcStatusOf(e, today)]) },
        { kind: "bars", id: "plan-category", title: "Upcoming per category", bars: tallyBroad(ahead), colorFor: broadColor },
        { kind: "bars", id: "plan-owner", title: "Upcoming per owner", bars: countBy(ahead, (e) => [canonicalOwnerName(e.owner) || "No owner"]) },
        { kind: "list", id: "plan-soon", title: "Next 60 days, not yet confirmed", rows: tentative.filter((e) => e.start <= in60).sort(bySoonest).map((e) => eventRow(e, dtcStatusOf(e, today))), empty: "Nothing tentative in the next 60 days." },
        { kind: "list", id: "plan-confirmed", title: "Confirmed and coming up", rows: ahead.filter((e) => dtcStatusOf(e, today) === "Confirmed").sort(bySoonest).map((e) => eventRow(e, broadCategory(e))), empty: "No confirmed events in this period." },
        { kind: "bars", id: "plan-portco", title: "PortCos on upcoming events", bars: countBy(ahead, (e) => e.portcos ?? []) },
      ];
    },
    followup: () => {
      const mine = followUpSummary(past, followUps.data ?? []);
      return [
        { kind: "list", id: "follow-missing", title: "Completed, no follow-up logged", rows: [...mine.missing].sort(byNewest).map((e) => eventRow(e, broadCategory(e))), empty: "Every completed event has a logged action." },
        { kind: "bars", id: "follow-actions", title: "Logged actions per event", bars: mine.actionsPerEvent },
        { kind: "bars", id: "follow-missing-category", title: "No follow-up, per category", bars: tallyBroad(mine.missing), colorFor: broadColor },
        { kind: "bars", id: "follow-missing-owner", title: "No follow-up, per owner", bars: countBy(mine.missing, (e) => [canonicalOwnerName(e.owner) || "No owner"]) },
      ];
    },
  };
  const cards = details[view]();
  const open = cards.find((c): c is Extract<DetailCard, { kind: "bars" }> => c.kind === "bars" && c.id === expanded);

  const wait = (value: string | number) => (isLoading ? "…" : value);
  const categoryLine = metrics.past.perCategory.map((b) => `${b.label} ${b.value}`).join(" · ") || "None in the last six months";
  const avg = growth.recent == null ? "No attendee counts yet" : `${Math.round(growth.recent)} per event${growthValue ? ` · ${growthValue}` : ""}`;
  const tiles: { view: EventView; value: string | number; hint: string }[] = [
    { view: "completed", value: wait(metrics.past.completed), hint: categoryLine },
    { view: "partners", value: wait(partnerAll.length), hint: `events with ${partnerNames.size} partner${partnerNames.size === 1 ? "" : "s"} · ${windows.past.filter(hasPartner).length} done, ${windows.ahead.filter(hasPartner).length} ahead` },
    { view: "portcos", value: wait(pct(metrics.coverage.rate)), hint: `${metrics.coverage.covered} of ${metrics.coverage.total} active PortCos on an event` },
    { view: "attendees", value: wait(metrics.past.attendees.toLocaleString()), hint: avg },
    { view: "planning", value: wait(metrics.planning.total), hint: `${metrics.planning.confirmed} confirmed · ${metrics.planning.considering} considering · ${metrics.planning.potential} potential` },
    { view: "followup", value: followUps.isError ? "—" : followUps.isLoading || isLoading ? "…" : pct(follow.rate),
      hint: followUps.isError ? "Logged actions are unavailable right now" : `${follow.followed.length} of ${windows.past.length} completed events have a logged action` },
  ];

  if (data?.error) return <p className="text-sm text-muted-foreground">Event data is unavailable right now.</p>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="border-border xl:col-span-2">
          <CardContent className="flex h-full flex-col p-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-foreground">
                  Events by month{category ? ` · ${category}` : ""}
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  {isLoading ? "Loading…" : `${scoped.length} events · ${scopeLabel} · highlighting ${VIEW_LABELS[view]} · click a month or a color to focus`}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Event status">
                  {DASHBOARD_STATUSES.map((st) => (
                    <label key={st} className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-foreground">
                      <Checkbox checked={statuses.includes(st)} onCheckedChange={() => toggleStatus(st)} aria-label={`Show ${st} events`} />
                      {st}
                    </label>
                  ))}
                </div>
                {month != null && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setMonth(null)}>All 13 months</Button>}
              </div>
            </div>
            <div className="relative mt-1 min-h-[200px] flex-1">
              <div className="absolute inset-0">
                <MonthlyEventBars rows={rows} month={month} onMonth={setMonth} today={today} height="100%" />
              </div>
            </div>
            <BroadLegend rows={legendRows} selected={category} onSelect={setCategory} />
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="space-y-2 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-foreground">Key metrics</h2>
              <p className="truncate text-[11px] text-muted-foreground">{category ?? "All categories"} · six months back and ahead</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {tiles.map((t) => <MetricTile key={t.view} label={VIEW_LABELS[t.view]} value={t.value} hint={t.hint} active={view === t.view} onClick={() => onView(t.view)} />)}
            </div>
          </CardContent>
        </Card>
      </div>
      <section aria-label={`${VIEW_LABELS[view]} details`} className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="font-display text-base font-semibold text-foreground">{VIEW_LABELS[view]}</h2>
          <p className="text-xs text-muted-foreground">{month == null ? "Whole window" : scopeLabel}{category ? ` · ${category}` : ""}</p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => c.kind === "bars"
            ? <BreakdownCard key={c.id} title={c.title} bars={c.bars} {...(c.colorFor ? { colorFor: c.colorFor } : {})} onExpand={() => setExpanded(c.id)} />
            : <ListCard key={c.id} title={c.title} rows={c.rows} empty={c.empty} />)}
        </div>
      </section>
      <Dialog open={!!open} onOpenChange={(o) => !o && setExpanded(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{open?.title} · {scopeLabel}</DialogTitle></DialogHeader>
          {open && <BarList bars={open.bars} {...(open.colorFor ? { colorFor: open.colorFor } : {})} />}
        </DialogContent>
      </Dialog>
      <VicChartBuilder dashboard="events" records={chartRecords} loading={isLoading}
        colorFor={(s) => (types.some((t) => t.name === s) ? colorOf(s) : undefined)} />
    </div>
  );
}
