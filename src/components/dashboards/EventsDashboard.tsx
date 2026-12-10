import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Maximize2 } from "lucide-react";
import { fetchPlannerFn } from "@/utils/event-planner.functions";
import { EVENT_TYPES, eventTypesFor, eventBreakdowns, eventsInRollingScope, monthlyByBroadRolling, BROAD_CATEGORIES, DASHBOARD_STATUSES, pipelineKey, broadCategory, eventsPerPartner, type MonthRow, type Bar as BarRow } from "@/lib/events-dashboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VicChartBuilder } from "@/components/dashboards/VicCharts";
import { eventChartRecords, eventKeyMetrics } from "@/lib/events-dashboard";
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
  const series = BROAD_CATEGORIES.flatMap((c) => [
    { key: c.label, color: broadColor(c.label), pipeline: false },
    { key: pipelineKey(c.label), color: broadColor(c.label), pipeline: true },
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
          <Bar key={t.key} dataKey={t.key} stackId="m" fill={t.color} stroke={t.pipeline ? t.color : undefined}
            strokeDasharray={t.pipeline ? "3 2" : undefined} strokeWidth={t.pipeline ? 1 : 0} className={onMonth ? "cursor-pointer" : undefined}>
            {rows.map((r) => {
              const base = t.pipeline ? 0.3 : 1;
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

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="min-w-0">
      <p className="font-display text-xl font-semibold leading-tight tabular-nums text-foreground">{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{label}</p>
      {hint && <p className="truncate text-[10px] text-muted-foreground" title={hint}>{hint}</p>}
    </div>
  );
}

function MiniList({ title, bars, colorFor }: { title: string; bars: BarRow[]; colorFor?: (label: string) => string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {bars.length === 0 ? <p className="text-[11px] text-muted-foreground">None</p> : (
        <ul className="space-y-0.5">
          {bars.slice(0, 4).map((b) => (
            <li key={b.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                {colorFor && <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colorFor(b.label) }} />}
                <span className="truncate" title={b.label}>{b.label}</span>
              </span>
              <span className="tabular-nums text-muted-foreground">{b.value}</span>
            </li>
          ))}
          {bars.length > 4 && <li className="text-[10px] text-muted-foreground">+{bars.length - 4} more</li>}
        </ul>
      )}
    </div>
  );
}

export function EventsDashboard() {
  const { data, isLoading } = useQuery(plannerDashboardQuery);
  const [today] = useState(todayIso);
  const [month, setMonth] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<string[]>([...DASHBOARD_STATUSES]);
  const toggleStatus = (st: string) => setStatuses((cur) => (cur.includes(st) ? cur.filter((x) => x !== st) : [...cur, st]));
  const inCategory = useMemo(() => (data?.events ?? []).filter((event) => !category || broadCategory(event) === category), [data?.events, category]);
  const statusEvents = useMemo(() => (data?.events ?? []).filter((event) => statuses.includes(dtcStatusOf(event, today))), [data?.events, statuses, today]);
  const events = useMemo(() => statusEvents.filter((event) => !category || broadCategory(event) === category), [statusEvents, category]);
  const types = useMemo(() => eventTypesFor(data?.partnerCategories ?? []), [data?.partnerCategories]);
  const colorOf = (name: string) => typeColor(name, types);
  const legendRows = useMemo(() => monthlyByBroadRolling(statusEvents, today), [statusEvents, today]);
  const rows = useMemo(() => monthlyByBroadRolling(events, today), [events, today]);
  const scoped = useMemo(() => eventsInRollingScope(events, today, month), [events, today, month]);
  const b = useMemo(() => eventBreakdowns(scoped, data?.attendees ?? [], types), [scoped, data?.attendees, types]);
  const metrics = useMemo(() => eventKeyMetrics(inCategory, data?.attendees ?? [], today, data?.officialPortcos ?? []), [inCategory, data?.attendees, data?.officialPortcos, today]);
  const scopeLabel = month == null ? `${rows[0]?.month ?? ""} – ${rows[rows.length - 1]?.month ?? ""}` : rows[month]?.month ?? "Selected month";
  const cards: { id: string; title: string; bars: BarRow[]; colorFor?: (l: string) => string }[] = [
    { id: "attendees", title: "Attendees per event", bars: b.attendeesPerEvent },
    { id: "portco", title: "Events per PortCo", bars: b.perPortco },
    { id: "domain", title: "Events per domain", bars: b.perDomain },
    { id: "city", title: "Events per city", bars: b.perCity },
    { id: "category", title: "Events per category", bars: tallyBroad(scoped), colorFor: broadColor },
    { id: "partner", title: "Events per partner", bars: eventsPerPartner(scoped) },
    { id: "type", title: "Events per type", bars: b.perType, colorFor: colorOf },
  ];
  const open = cards.find((c) => c.id === expanded);
  const chartRecords = useMemo(() => ({ events: eventChartRecords(events, data?.attendees ?? [], types) }), [events, data?.attendees, types]);
  const growth = metrics.attendeeGrowth;
  const growthValue = growth.rate == null ? "—" : `${growth.rate >= 0 ? "+" : ""}${Math.round(growth.rate * 100)}%`;
  const growthHint = growth.recent == null ? "No attendee counts recorded yet"
    : growth.prior == null ? `${Math.round(growth.recent)} per event · nothing earlier to compare`
    : `${Math.round(growth.recent)} per event vs ${Math.round(growth.prior)} before`;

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
                  {isLoading ? "Loading…" : `${scoped.length} events · ${scopeLabel} · click a month or a color to focus`}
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
          <CardContent className="space-y-3 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-foreground">Key metrics</h2>
              <p className="truncate text-[11px] text-muted-foreground">{category ?? "All categories"}</p>
            </div>
            <section aria-label="Last six months" className="space-y-2">
              <p className="text-[11px] font-semibold text-foreground">Last six months <span className="font-normal text-muted-foreground">· completed</span></p>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Events completed" value={isLoading ? "…" : metrics.past.completed} />
                <Stat label="Attendees" value={isLoading ? "…" : metrics.past.attendees} />
                <Stat label="Cities" value={isLoading ? "…" : metrics.past.perCity.length} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <MiniList title="Category" bars={metrics.past.perCategory} colorFor={broadColor} />
                <MiniList title="City" bars={metrics.past.perCity} />
                <MiniList title="Domain" bars={metrics.past.perDomain} />
              </div>
            </section>
            <section aria-label="Planning" className="space-y-2 border-t border-border pt-3">
              <p className="text-[11px] font-semibold text-foreground">Planning <span className="font-normal text-muted-foreground">· next six months</span></p>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Confirmed" value={isLoading ? "…" : metrics.planning.confirmed} />
                <Stat label="Considering" value={isLoading ? "…" : metrics.planning.considering} />
                <Stat label="Potential" value={isLoading ? "…" : metrics.planning.potential} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="PortCo coverage" value={isLoading ? "…" : pct(metrics.coverage.rate)}
                  hint={`${metrics.coverage.covered} of ${metrics.coverage.total} PortCos`} />
                <Stat label="Attendee growth" value={isLoading ? "…" : growthValue} hint={growthHint} />
                <Stat label="Attendee conversion" value={isLoading ? "…" : pct(metrics.conversion.rate)}
                  hint={metrics.conversion.invited ? `${metrics.conversion.attended} attended of ${metrics.conversion.invited} invited` : "No invite lists recorded yet"} />
              </div>
            </section>
          </CardContent>
        </Card>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {cards.map((c) => <BreakdownCard key={c.id} title={c.title} bars={c.bars} colorFor={c.colorFor} onExpand={() => setExpanded(c.id)} />)}
      </div>
      <Dialog open={!!open} onOpenChange={(o) => !o && setExpanded(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{open?.title} · {scopeLabel}</DialogTitle></DialogHeader>
          {open && <BarList bars={open.bars} colorFor={open.colorFor} />}
        </DialogContent>
      </Dialog>
      <VicChartBuilder dashboard="events" records={chartRecords} loading={isLoading}
        colorFor={(s) => (types.some((t) => t.name === s) ? colorOf(s) : undefined)} />
    </div>
  );
}
