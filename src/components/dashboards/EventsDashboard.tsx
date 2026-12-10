import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { fetchEventOutreachFn } from "@/utils/campaigns.functions";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Maximize2 } from "lucide-react";
import { fetchPlannerFn } from "@/utils/event-planner.functions";
import { EVENT_TYPES, eventTypesFor, BROAD_CATEGORIES, pipelineKey, broadCategory, type MonthRow, type Bar as BarRow } from "@/lib/events-dashboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VicChartBuilder } from "@/components/dashboards/VicCharts";
import {
  activePortcos, eventChartRecords, eventKeyMetrics, attendeeIndex, audienceBreakdown, countBy, eventCity, eventMonthKey, eventType,
  eventWindows, hasPartner, portcosWithoutEvents, sumBy, isVirtualEvent, networkMix, outreachSummary, eventsWithoutFollowUpCampaign,
  windowEvents, eventsStatusChart, partnersChart, portcosChart, attendeesChart, networkChart, outreachChart,
  type EventView, type ViewChart, type OutreachCampaign,
} from "@/lib/events-dashboard";
import type { PlannerEvent } from "@/lib/event-planner";
import { dtcStatusOf } from "@/lib/event-planner";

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

interface TileStat { value: string | number; label: string }

function MetricTile({ label, stats, hint, active, onClick }: { label: string; stats: TileStat[]; hint: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`flex min-w-0 flex-col rounded-lg border p-3 text-left transition-colors ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:border-foreground/40"}`}>
      <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="flex flex-wrap items-baseline gap-x-3">
        {stats.map((s) => (
          <span key={s.label} className="inline-flex min-w-0 items-baseline gap-1">
            <span className="font-display text-2xl font-semibold leading-tight tabular-nums text-foreground">{s.value}</span>
            <span className="truncate text-[11px] text-muted-foreground">{s.label}</span>
          </span>
        ))}
      </span>
      <span className="line-clamp-2 text-[11px] text-muted-foreground" title={hint}>{hint}</span>
    </button>
  );
}

const seriesColor = (name: string) => `var(--planner-${name})`;

/** The monthly chart for the chosen tile: stacked series that change with the tile; faded series are still tentative. */
function ViewBars({ chart, month, onMonth, today }: { chart: ViewChart; month: number | null; onMonth: (m: number | null) => void; today: string }) {
  const currentMonth = chart.rows.find((row) => row.key === today.slice(0, 7))?.month;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={chart.rows} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}
        onClick={(s) => { if (s?.activeTooltipIndex == null) return; const i = Number(s.activeTooltipIndex); onMonth(month === i ? null : i); }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="month" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
        {currentMonth && (
          <ReferenceLine x={currentMonth} stroke="var(--primary)" strokeWidth={1.5} strokeDasharray="4 3"
            label={{ value: "Today", position: "insideTop", fill: "var(--primary)", fontSize: 11, fontWeight: 600 }} />
        )}
        <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} />
        {chart.series.map((t) => (
          <Bar key={t.key} dataKey={t.key} stackId="m" isAnimationActive={false} fill={seriesColor(t.color)} stroke={t.faded ? seriesColor(t.color) : undefined}
            strokeDasharray={t.faded ? "3 2" : undefined} strokeWidth={t.faded ? 1 : 0} className="cursor-pointer">
            {chart.rows.map((r) => {
              const base = t.faded ? 0.35 : 1;
              return <Cell key={r.month} fillOpacity={month == null || month === r.index ? base : base * 0.25} />;
            })}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

function ViewLegend({ chart }: { chart: ViewChart }) {
  if (!chart.series.length) return <p className="mt-2 text-[11px] text-muted-foreground">Nothing recorded in these months yet.</p>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      {chart.series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className={`h-2.5 w-2.5 rounded-sm ${s.faded ? "border border-dashed" : ""}`}
            style={{ background: seriesColor(s.color), opacity: s.faded ? 0.45 : 1, borderColor: seriesColor(s.color) }} />
          {s.key}
        </span>
      ))}
    </div>
  );
}

type DetailCard =
  | { kind: "bars"; id: string; title: string; bars: BarRow[]; colorFor?: (l: string) => string }
  | { kind: "list"; id: string; title: string; rows: ListRow[]; empty: string };

const VIEW_LABELS: Record<EventView, string> = {
  events: "Events", partners: "Partners", portcos: "PortCo coverage", attendees: "Attendees", network: "Network", outreach: "Outreach & follow-up",
};
const CHART_TITLES: Record<EventView, string> = {
  events: "Events by month, by status",
  partners: "Partner events by month, by partner",
  portcos: "PortCos on events each month, by domain",
  attendees: "Attendees by month, in person and virtual",
  network: "People on events each month, network and new",
  outreach: "Campaign messages sent by month",
};
const NO_CAMPAIGNS: OutreachCampaign[] = [];

export function EventsDashboard({ view, onView }: { view: EventView; onView: (view: EventView) => void }) {
  const { data, isLoading } = useQuery(plannerDashboardQuery);
  const fetchOutreach = useServerFn(fetchEventOutreachFn);
  const outreachQ = useQuery({ queryKey: ["event-outreach"], queryFn: () => fetchOutreach(), staleTime: 5 * 60_000 });
  const [today] = useState(todayIso);
  const [month, setMonth] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const events = useMemo(() => data?.events ?? [], [data?.events]);
  const attendees = useMemo(() => data?.attendees ?? [], [data?.attendees]);
  const official = useMemo(() => activePortcos(data?.officialPortcos ?? [], data?.exitedPortcos ?? []), [data?.officialPortcos, data?.exitedPortcos]);
  const campaigns = outreachQ.data?.campaigns ?? NO_CAMPAIGNS;
  const sends = useMemo(() => outreachQ.data?.sends ?? [], [outreachQ.data?.sends]);
  const types = useMemo(() => eventTypesFor(data?.partnerCategories ?? []), [data?.partnerCategories]);
  const colorOf = (name: string) => typeColor(name, types);
  const index = useMemo(() => attendeeIndex(attendees), [attendees]);
  const windows = useMemo(() => eventWindows(events, today), [events, today]);
  const metrics = useMemo(() => eventKeyMetrics(events, attendees, today, official), [events, attendees, official, today]);
  const chart = useMemo((): ViewChart => {
    switch (view) {
      case "events": return eventsStatusChart(events, today);
      case "partners": return partnersChart(events, today);
      case "portcos": return portcosChart(events, today, official, data?.portcoDomains ?? {});
      case "attendees": return attendeesChart(events, today, index.headcount);
      case "network": return networkChart(events, today, attendees);
      case "outreach": return outreachChart(campaigns, sends, today);
    }
  }, [view, events, today, official, data?.portcoDomains, index, attendees, campaigns, sends]);
  const rows = chart.rows;
  const scopeLabel = month == null ? `${rows[0]?.month ?? ""} – ${rows[rows.length - 1]?.month ?? ""}` : rows[month]?.month ?? "Selected month";
  const chartTotal = (month == null ? rows : rows.filter((r) => r.index === month)).reduce((n, r) => n + r.total, 0);
  const chartRecords = useMemo(() => ({ events: eventChartRecords(events, attendees, types) }), [events, attendees, types]);
  const growth = metrics.attendeeGrowth;

  // Sets behind the tiles; a clicked month narrows the detail cards to that month.
  const monthKey = month == null ? null : rows[month]?.key ?? null;
  const inMonth = (list: PlannerEvent[]) => (monthKey ? list.filter((e) => eventMonthKey(e) === monthKey) : list);
  const all = [...windows.past, ...windows.ahead];
  const partnerAll = all.filter(hasPartner);
  const partnerNames = new Set(partnerAll.map((e) => e.partners[0]!.trim()));
  const past = inMonth(windows.past), ahead = inMonth(windows.ahead), both = [...past, ...ahead];
  const byNewest = (a: PlannerEvent, b: PlannerEvent) => b.start.localeCompare(a.start);
  const bySoonest = (a: PlannerEvent, b: PlannerEvent) => a.start.localeCompare(b.start);
  const eventRow = (e: PlannerEvent, right?: string): ListRow => ({
    id: e.urid, primary: e.name, secondary: [shortDate(e.start), eventCity(e.location)].filter(Boolean).join(" · "), ...(right ? { right } : {}),
  });
  const in60 = new Date(Date.parse(`${today}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10);
  const inWindow = useMemo(() => windowEvents(events, today), [events, today]);
  const mixAll = useMemo(() => networkMix(inWindow, attendees), [inWindow, attendees]);
  const outreachAll = useMemo(() => outreachSummary(campaigns, sends, today), [campaigns, sends, today]);
  const virtualSeats = windows.past.filter(isVirtualEvent).reduce((n, e) => n + index.headcount(e), 0);
  const campaignRow = (c: OutreachCampaign, sent: number): ListRow => ({
    id: c.id, primary: c.name, secondary: [c.events.join(", "), c.owner].filter(Boolean).join(" · "), right: `${sent} sent of ${c.members}`,
  });

  const details: Record<EventView, () => DetailCard[]> = {
    events: () => {
      const tentative = ahead.filter((e) => dtcStatusOf(e, today) !== "Confirmed");
      return [
        { kind: "bars", id: "category", title: "Events per category", bars: tallyBroad(both), colorFor: broadColor },
        { kind: "bars", id: "type", title: "Events per type", bars: countBy(both, (e) => [eventType(e, types)]), colorFor: colorOf },
        { kind: "bars", id: "city", title: "Events per city", bars: countBy(both, (e) => [eventCity(e.location)]) },
        { kind: "list", id: "list", title: "Completed events", rows: [...past].sort(byNewest).map((e) => eventRow(e, broadCategory(e))), empty: "No completed events in this period." },
        { kind: "list", id: "plan-confirmed", title: "Confirmed and coming up", rows: ahead.filter((e) => dtcStatusOf(e, today) === "Confirmed").sort(bySoonest).map((e) => eventRow(e, broadCategory(e))), empty: "No confirmed events in this period." },
        { kind: "list", id: "plan-soon", title: "Next 60 days, not yet confirmed", rows: tentative.filter((e) => e.start <= in60).sort(bySoonest).map((e) => eventRow(e, dtcStatusOf(e, today))), empty: "Nothing tentative in the next 60 days." },
      ];
    },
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
        { kind: "bars", id: "portco-domain", title: "PortCo events per event domain", bars: countBy(named, (e) => e.sectors ?? []) },
        { kind: "bars", id: "portco-category", title: "PortCo events per category", bars: tallyBroad(named), colorFor: broadColor },
        { kind: "bars", id: "portco-per-event", title: "PortCos per event", bars: named.map((e) => ({ label: e.name, value: e.portcos.length })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)) },
      ];
    },
    attendees: () => [
      { kind: "bars", id: "attendees", title: "Attendees per event", bars: sumBy(past, (e) => e.name, index.headcount) },
      { kind: "bars", id: "attendee-format", title: "In person and virtual", bars: sumBy(past, (e) => (isVirtualEvent(e) ? "Virtual" : "In person"), index.headcount) },
      { kind: "bars", id: "attendee-city", title: "Attendees per city", bars: sumBy(past, (e) => eventCity(e.location), index.headcount) },
      { kind: "bars", id: "attendee-category", title: "Attendees per category", bars: sumBy(past, (e) => broadCategory(e), index.headcount), colorFor: broadColor },
      { kind: "bars", id: "attendee-partner", title: "Attendees per partner", bars: sumBy(past.filter(hasPartner), (e) => e.partners[0] ?? "", index.headcount) },
    ],
    network: () => {
      const listed = inMonth(inWindow);
      const audience = audienceBreakdown(listed, attendees);
      const mix = networkMix(listed, attendees);
      return [
        { kind: "bars", id: "net-new", title: "New people per event", bars: mix.newPerEvent },
        { kind: "bars", id: "net-known", title: "Network people per event", bars: mix.networkPerEvent },
        { kind: "bars", id: "audience", title: "Who came, by type", bars: audience.perKind },
        { kind: "bars", id: "attendee-status", title: "Invited, registered, attended", bars: audience.perStatus },
        { kind: "bars", id: "repeat", title: "People at two or more events", bars: audience.repeat },
      ];
    },
    outreach: () => {
      const mine = outreachSummary(campaigns, sends, today, monthKey);
      return [
        { kind: "bars", id: "sent-campaign", title: "Messages sent per campaign", bars: mine.sentPerCampaign },
        { kind: "list", id: "outreach-campaigns", title: "Outreach campaigns", rows: mine.outreach.map((c) => campaignRow(c, mine.sentBy.get(c.id) ?? 0)), empty: "No outreach campaigns in this period." },
        { kind: "list", id: "followup-campaigns", title: "Follow-up campaigns", rows: mine.followUp.map((c) => campaignRow(c, mine.sentBy.get(c.id) ?? 0)), empty: "No follow-up campaigns in this period." },
        { kind: "list", id: "no-followup", title: "Completed, no follow-up campaign", rows: [...eventsWithoutFollowUpCampaign(past, campaigns)].sort(byNewest).map((e) => eventRow(e, broadCategory(e))), empty: "Every completed event has a follow-up campaign." },
      ];
    },
  };
  const cards = details[view]();
  const open = cards.find((c): c is Extract<DetailCard, { kind: "bars" }> => c.kind === "bars" && c.id === expanded);

  const wait = (value: string | number) => (isLoading ? "…" : value);
  const waitOutreach = (value: string | number) => (outreachQ.isError ? "—" : outreachQ.isLoading ? "…" : value);
  const growthText = growth.rate == null ? "" : ` · ${growth.rate >= 0 ? "+" : ""}${Math.round(growth.rate * 100)}% vs the six months before`;
  const tiles: { view: EventView; stats: TileStat[]; hint: string }[] = [
    { view: "events", stats: [{ value: wait(metrics.past.completed), label: "completed" }, { value: wait(metrics.planning.total), label: "planned" }],
      hint: `${metrics.planning.confirmed} confirmed · ${metrics.planning.considering} considering · ${metrics.planning.potential} potential` },
    { view: "partners", stats: [{ value: wait(partnerNames.size), label: "partners" }, { value: wait(partnerAll.length), label: "events" }],
      hint: `${windows.past.filter(hasPartner).length} done · ${windows.ahead.filter(hasPartner).length} ahead` },
    { view: "portcos", stats: [{ value: wait(pct(metrics.coverage.rate)), label: "of active PortCos" }],
      hint: `${metrics.coverage.covered} of ${metrics.coverage.total} · ${metrics.coverage.past} on past events, ${metrics.coverage.upcoming} on upcoming` },
    { view: "attendees", stats: [{ value: wait(metrics.past.attendees.toLocaleString()), label: "attendees" }],
      hint: growth.recent == null ? "No attendee counts yet" : `${Math.round(growth.recent)} per event${growthText} · ${virtualSeats.toLocaleString()} virtual` },
    { view: "network", stats: [{ value: wait(mixAll.total.toLocaleString()), label: "people" }, { value: wait(pct(mixAll.rate)), label: "in network" }],
      hint: `${mixAll.fresh.toLocaleString()} new to the network · invited, registered or attended` },
    { view: "outreach", stats: [{ value: waitOutreach(outreachAll.sent.toLocaleString()), label: "sent" }, { value: waitOutreach(outreachAll.outreach.length + outreachAll.followUp.length), label: "campaigns" }],
      hint: outreachQ.isError ? "Campaigns are unavailable right now" : `${outreachAll.outreach.length} outreach · ${outreachAll.followUp.length} follow-up` },
  ];

  if (data?.error) return <p className="text-sm text-muted-foreground">Event data is unavailable right now.</p>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="border-border xl:col-span-2">
          <CardContent className="flex h-full flex-col p-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-foreground">{CHART_TITLES[view]}</h2>
                <p className="text-[11px] text-muted-foreground">
                  {isLoading ? "Loading…" : `${chartTotal.toLocaleString()} · ${scopeLabel} · click a month to focus`}
                </p>
              </div>
              {month != null && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setMonth(null)}>All 13 months</Button>}
            </div>
            <div className="relative mt-1 min-h-[200px] flex-1">
              <div className="absolute inset-0">
                <ViewBars chart={chart} month={month} onMonth={setMonth} today={today} />
              </div>
            </div>
            <ViewLegend chart={chart} />
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="space-y-2 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-foreground">Key metrics</h2>
              <p className="truncate text-[11px] text-muted-foreground">Six months back and ahead</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {tiles.map((t) => <MetricTile key={t.view} label={VIEW_LABELS[t.view]} stats={t.stats} hint={t.hint} active={view === t.view} onClick={() => onView(t.view)} />)}
            </div>
          </CardContent>
        </Card>
      </div>
      <section aria-label={`${VIEW_LABELS[view]} details`} className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="font-display text-base font-semibold text-foreground">{VIEW_LABELS[view]}</h2>
          <p className="text-xs text-muted-foreground">{month == null ? "Whole window" : scopeLabel}</p>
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
