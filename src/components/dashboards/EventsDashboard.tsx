import { useEffect, useMemo, useState, type ReactNode } from "react";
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
import {
  activePortcos, eventKeyMetrics, attendeeIndex, countBy, eventCity, eventType, eventWindows, hasPartner, partnersOf, portcosWithoutEvents, sumBy,
  isVirtualEvent, networkMix, outreachSummary, campaignCoverage, splitBars, portcosByPriority, portcoPriority, trailingCompleted,
  eventsStatusChart, partnersChart, portcosChart, networkChart, outreachChart, eventFunnel, funnelSummary, funnelChart, funnelEvents,
  type EventView, type ViewChart, type ChartSeries, type SplitBar, type OutreachCampaign, type CampaignLine,
} from "@/lib/events-dashboard";
import type { PlannerEvent } from "@/lib/event-planner";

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

function BarList({ bars, colorFor }: { bars: BarRow[]; colorFor?: (label: string) => string }) {
  if (!bars.length) return <p className="text-xs text-muted-foreground py-6 text-center">Nothing in this period.</p>;
  const max = Math.max(...bars.map((b) => b.value));
  return (
    <ul className="space-y-1.5">
      {bars.map((b) => (
        <li key={b.label} className="grid grid-cols-[minmax(0,10rem)_1fr_2.5rem] items-center gap-2 text-xs">
          <span className="truncate text-foreground" title={b.label}>{b.label}</span>
          <span className="h-2.5 rounded-sm bg-muted overflow-hidden">
            <span className="block h-full rounded-sm" style={{ width: `${(b.value / max) * 100}%`, background: colorFor?.(b.label) ?? "var(--primary)" }} />
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{b.value.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  );
}

/** Completed (solid) beside planned (lighter) for each label; the numbers read completed · planned. */
function SplitBarList({ bars, colorFor }: { bars: SplitBar[]; colorFor?: (label: string) => string }) {
  if (!bars.length) return <p className="text-xs text-muted-foreground py-6 text-center">Nothing in this period.</p>;
  const max = Math.max(...bars.map((b) => b.completed + b.planned));
  return (
    <ul className="space-y-1.5">
      {bars.map((b) => {
        const color = colorFor?.(b.label) ?? "var(--primary)";
        return (
          <li key={b.label} className="grid grid-cols-[minmax(0,10rem)_1fr_3.5rem] items-center gap-2 text-xs">
            <span className="truncate text-foreground" title={b.label}>{b.label}</span>
            <span className="flex h-2.5 overflow-hidden rounded-sm bg-muted">
              <span className="block h-full" style={{ width: `${(b.completed / max) * 100}%`, background: color }} />
              <span className="block h-full" style={{ width: `${(b.planned / max) * 100}%`, background: color, opacity: 0.35 }} />
            </span>
            <span className="text-right tabular-nums text-muted-foreground" title={`${b.completed} completed · ${b.planned} planned`}>
              <span className="text-foreground">{b.completed}</span> · {b.planned}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function SplitKey() {
  return (
    <span className="inline-flex items-center gap-2 text-[10px] text-muted-foreground">
      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-primary" />Completed</span>
      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-primary opacity-35" />Planned</span>
    </span>
  );
}

function BreakdownCard({ title, count, split, onExpand, children }: { title: string; count: number; split: boolean; onExpand: () => void; children: ReactNode }) {
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate font-display text-sm font-semibold text-foreground" title={title}>{title}</h3>
            {split && <SplitKey />}
          </div>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={onExpand} aria-label={`Expand ${title}`}>
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>
        {children}
        {count > CARD_LIMIT && <p className="text-[11px] text-muted-foreground mt-2">+{count - CARD_LIMIT} more — expand to see all</p>}
      </CardContent>
    </Card>
  );
}
const CARD_LIMIT = 8;

const pct = (rate: number | null) => (rate == null ? "—" : `${Math.round(rate * 100)}%`);

const shortDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1]} ${Number(m[3])}, ’${m[1]!.slice(2)}` : "No date";
};

interface ListRow { id: string; primary: string; secondary?: string; right?: string }

function ListCard({ title, rows, empty, headline }: { title: string; rows: ListRow[]; empty: string; headline?: { value: string; label: string } }) {
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-foreground">{title}</h3>
          {!headline && <span className="text-[11px] tabular-nums text-muted-foreground">{rows.length}</span>}
        </div>
        {headline && (
          <p className="mb-2 flex items-baseline gap-2">
            <span className="font-display text-2xl font-semibold tabular-nums text-foreground">{headline.value}</span>
            <span className="text-xs text-muted-foreground">{headline.label}</span>
          </p>
        )}
        {rows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">{empty}</p> : (
          <ul className="max-h-64 divide-y divide-border overflow-y-auto pr-1">
            {rows.map((r) => (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate text-foreground" title={r.primary}>{r.primary}</span>
                  {r.secondary && <span className="block truncate text-[11px] text-muted-foreground">{r.secondary}</span>}
                </span>
                {r.right && <span className="max-w-[12rem] shrink-0 truncate text-[11px] text-muted-foreground" title={r.right}>{r.right}</span>}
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
      className={`flex h-full min-h-[5.75rem] min-w-0 flex-col justify-between gap-0.5 rounded-lg border p-3 text-left transition-colors ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:border-foreground/40"}`}>
      <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="flex flex-wrap items-baseline gap-x-3">
        {stats.map((s) => (
          <span key={s.label} className="inline-flex min-w-0 items-baseline gap-1">
            <span className="font-display text-2xl font-semibold leading-tight tabular-nums text-foreground">{s.value}</span>
            <span className="truncate text-[11px] text-muted-foreground">{s.label}</span>
          </span>
        ))}
      </span>
      <span className="truncate text-[11px] text-muted-foreground" title={hint}>{hint}</span>
    </button>
  );
}

const seriesColor = (name: string) => `var(--planner-${name})`;

/** The chart for the chosen tile: stacked series that change with the tile; faded series are still tentative. */
function ViewBars({ chart, series, month, onMonth }: { chart: ViewChart; series: ChartSeries[]; month: number | null; onMonth: (m: number | null) => void }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={chart.rows} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}
        onClick={(s) => { if (s?.activeTooltipIndex == null) return; const i = Number(s.activeTooltipIndex); onMonth(month === i ? null : i); }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="month" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
        {chart.todayLabel && (
          <ReferenceLine x={chart.todayLabel} stroke="var(--primary)" strokeWidth={1.5} strokeDasharray="4 3"
            label={{ value: "Today", position: "insideTop", fill: "var(--primary)", fontSize: 11, fontWeight: 600 }} />
        )}
        <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", fontSize: 12 }} />
        {series.map((t) => (
          <Bar key={t.key} dataKey={t.key} {...(chart.sideBySide ? {} : { stackId: "m" })} isAnimationActive={false} fill={seriesColor(t.color)} stroke={t.faded ? seriesColor(t.color) : undefined}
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

/** Each colour is a button: click to take that series off the chart, click again to put it back. */
function ViewLegend({ chart, off, onToggle }: { chart: ViewChart; off: string[]; onToggle: (key: string) => void }) {
  if (!chart.series.length) return <p className="mt-2 text-[11px] text-muted-foreground">Nothing recorded in this period yet.</p>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {chart.series.map((s) => {
        const on = !off.includes(s.key);
        return (
          <button key={s.key} type="button" aria-pressed={on} onClick={() => onToggle(s.key)} title={on ? `Hide ${s.key}` : `Show ${s.key}`}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors ${on ? "border-border bg-card text-foreground" : "border-dashed border-border text-muted-foreground line-through opacity-60 hover:opacity-100"}`}>
            <span className={`h-2.5 w-2.5 rounded-sm ${s.faded ? "border border-dashed" : ""}`}
              style={{ background: seriesColor(s.color), opacity: on ? (s.faded ? 0.45 : 1) : 0.3, borderColor: seriesColor(s.color) }} />
            {s.key}
          </button>
        );
      })}
    </div>
  );
}

interface FunnelStage { label: string; value: number | null; note: string; color: string }

/** The funnel as shrinking bars: each step's number, and how it converts from the step before where both were recorded. */
function FunnelCard({ title, stages, footer }: { title: string; stages: FunnelStage[]; footer: string }) {
  const max = Math.max(1, ...stages.map((s) => s.value ?? 0));
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <h3 className="mb-3 font-display text-sm font-semibold text-foreground">{title}</h3>
        <ol className="space-y-2.5">
          {stages.map((s) => (
            <li key={s.label} className="grid grid-cols-[minmax(0,11rem)_1fr_3rem] items-center gap-2 text-xs">
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">{s.label}</span>
                <span className="block truncate text-[11px] text-muted-foreground" title={s.note}>{s.note}</span>
              </span>
              <span className={`h-5 overflow-hidden rounded-sm ${s.value == null ? "border border-dashed border-border" : "bg-muted"}`}>
                {s.value != null && <span className="block h-full rounded-sm" style={{ width: `${(s.value / max) * 100}%`, background: seriesColor(s.color) }} />}
              </span>
              <span className="text-right font-display text-sm font-semibold tabular-nums text-foreground">{s.value == null ? "—" : s.value.toLocaleString()}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[11px] text-muted-foreground">{footer}</p>
      </CardContent>
    </Card>
  );
}

interface FlowStep { label: string; value: number; color: string; /** Share of the step it converts from, when both were recorded. */ rate?: string }
interface FlowRow { id: string; name: string; date: string; steps: FlowStep[] }

/** One strip per event: each step as a number over a bar sized against the event's largest step; steps with nothing recorded stay dashed. */
function EventFlowCard({ title, rows, empty }: { title: string; rows: FlowRow[]; empty: string }) {
  return (
    <Card className="border-border md:col-span-2 xl:col-span-3">
      <CardContent className="p-4">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-foreground">{title}</h3>
          <span className="text-[11px] tabular-nums text-muted-foreground">{rows.length} event{rows.length === 1 ? "" : "s"}</span>
        </div>
        {rows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">{empty}</p> : (
          <ul className="max-h-[28rem] divide-y divide-border overflow-y-auto pr-1">
            {rows.map((r) => {
              const max = Math.max(1, ...r.steps.map((x) => x.value));
              return (
                <li key={r.id} className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 py-2.5 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium text-foreground" title={r.name}>{r.name}</span>
                    <span className="block text-[11px] text-muted-foreground">{r.date}</span>
                  </span>
                  <ol className="grid grid-cols-3 gap-x-2 gap-y-2 sm:grid-cols-6">
                    {r.steps.map((x) => (
                      <li key={x.label} className="min-w-0" title={x.value ? `${x.label}: ${x.value.toLocaleString()}${x.rate ? ` (${x.rate})` : ""}` : `${x.label}: not recorded`}>
                        <span className="flex items-baseline justify-between gap-1">
                          <span className={`font-display text-sm font-semibold tabular-nums ${x.value ? "text-foreground" : "text-muted-foreground"}`}>{x.value ? x.value.toLocaleString() : "—"}</span>
                          {x.value > 0 && x.rate && <span className="text-[10px] tabular-nums text-muted-foreground">{x.rate}</span>}
                        </span>
                        <span className={`mt-0.5 block h-2 overflow-hidden rounded-sm ${x.value ? "bg-muted" : "border border-dashed border-border"}`}>
                          {x.value > 0 && <span className="block h-full rounded-sm" style={{ width: `${Math.max(4, (x.value / max) * 100)}%`, background: seriesColor(x.color) }} />}
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{x.label}</span>
                      </li>
                    ))}
                  </ol>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

const CAMPAIGN_STATUS: Record<string, string> = { draft: "Draft", saved: "Saved", actioning: "Actioning", done: "Done", closed: "Closed" };
interface CampaignEventRow { id: string; name: string; meta: string; lines: CampaignLine[]; /** Campaign kinds this event should have; a missing one shows as a gap. */ expect: CampaignLine["kind"][] }
interface CampaignHeadline { value: string; label: string; detail: string }

/** Events with their campaigns: status, and messages sent out of the people on the campaign as a bar. */
function CampaignEventsCard({ title, headlines, rows, empty, wide }: { title: string; headlines: CampaignHeadline[]; rows: CampaignEventRow[]; empty: string; wide: boolean }) {
  const kindLabel = (k: CampaignLine["kind"]) => (k === "Demand" ? "Outreach" : "Follow-up");
  const kindColor = (k: CampaignLine["kind"]) => seriesColor(k === "Demand" ? "blue" : "emerald");
  return (
    <Card className={`border-border ${wide ? "xl:col-span-2" : ""}`}>
      <CardContent className="p-4">
        <h3 className="mb-2 font-display text-sm font-semibold text-foreground">{title}</h3>
        <div className="mb-3 flex flex-wrap gap-x-6 gap-y-2">
          {headlines.map((h) => (
            <p key={h.label} className="min-w-0">
              <span className="flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-foreground">{h.value}</span>
                <span className="text-xs text-muted-foreground">{h.label}</span>
              </span>
              <span className="block text-[11px] text-muted-foreground">{h.detail}</span>
            </p>
          ))}
        </div>
        {rows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">{empty}</p> : (
          <ul className="max-h-80 divide-y divide-border overflow-y-auto pr-1">
            {rows.map((r) => (
              <li key={r.id} className="py-2">
                <p className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate font-medium text-foreground" title={r.name}>{r.name}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{r.meta}</span>
                </p>
                <ul className="mt-1 space-y-1">
                  {r.lines.map((c) => (
                    <li key={c.id} className="text-[11px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: kindColor(c.kind) }} />
                        <span className="shrink-0 text-muted-foreground">{kindLabel(c.kind)}</span>
                        <span className="min-w-0 flex-1 truncate text-foreground" title={c.name}>{c.name}</span>
                        <span className="shrink-0 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">{CAMPAIGN_STATUS[c.status] ?? c.status}</span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="block h-1.5 min-w-0 flex-1 overflow-hidden rounded-sm bg-muted">
                          <span className="block h-full rounded-sm" style={{ width: `${c.people ? Math.min(100, (c.sent / c.people) * 100) : c.sent ? 100 : 0}%`, background: kindColor(c.kind) }} />
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground"><span className="font-semibold text-foreground">{c.sent.toLocaleString()}</span> of {c.people.toLocaleString()} sent</span>
                      </span>
                    </li>
                  ))}
                  {r.expect.filter((k) => !r.lines.some((c) => c.kind === k)).map((k) => (
                    <li key={k} className="rounded-sm border border-dashed border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">No {kindLabel(k).toLowerCase()} campaign</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

type DetailCard =
  | { kind: "flow"; id: string; title: string; rows: FlowRow[]; empty: string }
  | { kind: "campaigns"; id: string; title: string; headlines: CampaignHeadline[]; rows: CampaignEventRow[]; empty: string; wide: boolean }
  | { kind: "funnel"; id: string; title: string; stages: FunnelStage[]; footer: string }
  | { kind: "bars"; id: string; title: string; bars: BarRow[]; colorFor?: (l: string) => string }
  | { kind: "split"; id: string; title: string; bars: SplitBar[]; colorFor?: (l: string) => string }
  | { kind: "list"; id: string; title: string; rows: ListRow[]; empty: string; headline?: { value: string; label: string } };

const VIEW_LABELS: Record<EventView, string> = {
  events: "Events", partners: "Partners", portcos: "PortCo coverage", people: "People", funnel: "Event funnel", outreach: "Outreach & follow-up",
};
const CHART_TITLES: Record<EventView, string> = {
  events: "Events by month, by status",
  partners: "Partner events by month, by partner",
  portcos: "PortCos on events each month, by domain",
  people: "People at events by month, last 12 months",
  funnel: "Event funnel by month: targeted, invited, outreach, accepted, attended, follow-up",
  outreach: "Campaign messages sent by week, 60 days back and ahead",
};
const NO_CAMPAIGNS: OutreachCampaign[] = [];
const NO_MAP: Record<string, string> = {};

export function EventsDashboard({ view, onView }: { view: EventView; onView: (view: EventView) => void }) {
  const { data, isLoading } = useQuery(plannerDashboardQuery);
  const fetchOutreach = useServerFn(fetchEventOutreachFn);
  const outreachQ = useQuery({ queryKey: ["event-outreach"], queryFn: () => fetchOutreach(), staleTime: 5 * 60_000 });
  const [today] = useState(todayIso);
  const [month, setMonth] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Series switched off per tile; Potential starts off so the Events chart shows what is done or planned.
  const [hidden, setHidden] = useState<Partial<Record<EventView, string[]>>>({ events: ["Potential"] });
  useEffect(() => { setMonth(null); }, [view]);
  const events = useMemo(() => data?.events ?? [], [data?.events]);
  const attendees = useMemo(() => data?.attendees ?? [], [data?.attendees]);
  const official = useMemo(() => activePortcos(data?.officialPortcos ?? [], data?.exitedPortcos ?? []), [data?.officialPortcos, data?.exitedPortcos]);
  const priorities = data?.portcoPriorities ?? NO_MAP;
  const campaigns = outreachQ.data?.campaigns ?? NO_CAMPAIGNS;
  const sends = useMemo(() => outreachQ.data?.sends ?? [], [outreachQ.data?.sends]);
  const types = useMemo(() => eventTypesFor(data?.partnerCategories ?? []), [data?.partnerCategories]);
  const colorOf = (name: string) => typeColor(name, types);
  const index = useMemo(() => attendeeIndex(attendees), [attendees]);
  const windows = useMemo(() => eventWindows(events, today), [events, today]);
  const trailing = useMemo(() => trailingCompleted(events, today), [events, today]);
  const metrics = useMemo(() => eventKeyMetrics(events, attendees, today, official), [events, attendees, official, today]);
  const outreachBars = useMemo(() => outreachChart(campaigns, sends, today), [campaigns, sends, today]);
  const funnelRows = useMemo(() => eventFunnel(funnelEvents(events, today), attendees, campaigns, sends), [events, today, attendees, campaigns, sends]);
  const chart = useMemo((): ViewChart => {
    switch (view) {
      case "events": return eventsStatusChart(events, today);
      case "partners": return partnersChart(events, today);
      case "portcos": return portcosChart(events, today, official, data?.portcoDomains ?? {});
      case "people": return networkChart(events, today, attendees);
      case "funnel": return funnelChart(funnelRows, today);
      case "outreach": return outreachBars;
    }
  }, [view, events, today, official, data?.portcoDomains, attendees, outreachBars, funnelRows]);
  const rows = chart.rows;
  const off = hidden[view] ?? [];
  const shown = chart.series.filter((s) => !off.includes(s.key));
  const toggleSeries = (key: string) => setHidden((h) => {
    const cur = h[view] ?? [];
    return { ...h, [view]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] };
  });
  const period = view === "outreach" ? "week" : "month";
  const scopeLabel = month == null ? `${rows[0]?.month ?? ""} – ${rows[rows.length - 1]?.month ?? ""}` : `${view === "outreach" ? "Week of " : ""}${rows[month]?.month ?? "Selected period"}`;
  const chartTotal = (month == null ? rows : rows.filter((r) => r.index === month)).reduce((n, r) => n + shown.reduce((m, s) => m + ((r[s.key] as number | undefined) ?? 0), 0), 0);

  // Sets behind the cards; a clicked bar narrows them to that month (or week).
  const selected = month == null ? null : rows[month]?.key ?? null;
  const inSel = (list: PlannerEvent[]) => (selected ? list.filter((e) => chart.bucketOf(e.start) === selected) : list);
  const past = inSel(windows.past), planned = inSel(windows.planned), both = [...past, ...planned];
  const trail = inSel(trailing);
  const partnerAll = [...windows.past, ...windows.planned].filter(hasPartner);
  const partnerNames = new Set(partnerAll.flatMap(partnersOf));
  const byNewest = (a: PlannerEvent, b: PlannerEvent) => b.start.localeCompare(a.start);
  const bySoonest = (a: PlannerEvent, b: PlannerEvent) => a.start.localeCompare(b.start);
  const mixAll = useMemo(() => networkMix(trailing, attendees), [trailing, attendees]);
  const outreachAll = useMemo(() => outreachSummary(campaigns, sends, (d) => outreachBars.bucketOf(d) != null), [campaigns, sends, outreachBars]);
  const funnelAll = useMemo(() => funnelSummary(funnelRows), [funnelRows]);
  const stepOf = (sum: typeof funnelAll, step: string) => sum.steps.find((x) => x.step === step) ?? { value: 0, events: 0 };
  const officialSet = new Set(official.map((p) => p.toLowerCase()));
  const activeOn = (e: PlannerEvent) => (e.portcos ?? []).filter((p) => officialSet.has(p.trim().toLowerCase()));

  const details: Record<EventView, () => DetailCard[]> = {
    events: () => [
      { kind: "split", id: "category", title: "Events per category", bars: splitBars(past, planned, (e) => [broadCategory(e)]), colorFor: broadColor },
      { kind: "split", id: "type", title: "Events per type", bars: splitBars(past, planned, (e) => [eventType(e, types)]), colorFor: colorOf },
      { kind: "split", id: "city", title: "Events per city", bars: splitBars(past, planned, (e) => [eventCity(e.location)]) },
      { kind: "bars", id: "plan-priority", title: "PortCos in event planning, by priority", bars: portcosByPriority(planned, official, priorities) },
      { kind: "bars", id: "plan-portcos", title: "PortCos in event planning", bars: countBy(planned, activeOn) },
      { kind: "bars", id: "plan-partners", title: "Partners in event planning", bars: countBy(planned, partnersOf) },
    ],
    partners: () => {
      const done = past.filter(hasPartner), next = planned.filter(hasPartner);
      const real = (list: PlannerEvent[]) => list.filter((e) => !isVirtualEvent(e));
      return [
        { kind: "split", id: "partner", title: "Events per partner", bars: splitBars(done, next, partnersOf) },
        { kind: "split", id: "partner-virtual", title: "Virtual events per partner", bars: splitBars(done.filter(isVirtualEvent), next.filter(isVirtualEvent), partnersOf) },
        { kind: "split", id: "partner-inperson", title: "In-person events per partner", bars: splitBars(real(done), real(next), partnersOf) },
        { kind: "split", id: "partner-city", title: "Partner events per city", bars: splitBars(done, next, (e) => [eventCity(e.location)]) },
      ];
    },
    portcos: () => {
      const named = (list: PlannerEvent[]) => list.filter((e) => activeOn(e).length > 0);
      const none = portcosWithoutEvents(both, official);
      const priorityOf = (p: string) => portcoPriority(p, priorities);
      const one = (side: "completed" | "planned") => (e: PlannerEvent): SplitBar => ({ label: e.name, completed: 0, planned: 0, [side]: activeOn(e).length });
      return [
        { kind: "split", id: "portco", title: "Events per PortCo", bars: splitBars(past, planned, activeOn) },
        { kind: "split", id: "portco-needle", title: "Events per Needle Mover", bars: splitBars(past, planned, (e) => activeOn(e).filter((p) => priorityOf(p) === "Needle Mover")) },
        { kind: "list", id: "portco-white", title: "Event white space", rows: none.filter((p) => ["Needle Mover", "Nurture"].includes(priorityOf(p))).sort((a, b) => priorityOf(a).localeCompare(priorityOf(b)) || a.localeCompare(b)).map((p) => ({ id: p, primary: p, right: priorityOf(p) })), empty: "Every Needle Mover and Nurture company is on an event." },
        { kind: "list", id: "portco-none", title: "PortCos with no events", rows: none.map((p) => ({ id: p, primary: p, ...(priorityOf(p) ? { right: priorityOf(p) } : {}) })), empty: "Every active PortCo is on at least one event." },
        { kind: "split", id: "portco-domain", title: "PortCo events per domain", bars: splitBars(named(past), named(planned), (e) => e.sectors ?? []) },
        { kind: "split", id: "portco-per-event", title: "PortCos per event", bars: [...named(past).map(one("completed")), ...named(planned).map(one("planned"))].sort((a, b) => b.completed + b.planned - (a.completed + a.planned) || a.label.localeCompare(b.label)) },
      ];
    },
    people: () => {
      const mix = networkMix(trail, attendees);
      const listed = trail.filter((e) => index.listed(e) > 0);
      return [
        { kind: "bars", id: "attendees", title: "Attendees per event", bars: sumBy(listed, (e) => e.name, index.listed) },
        { kind: "bars", id: "net-new", title: "New names per event", bars: mix.newPerEvent },
        { kind: "bars", id: "net-known", title: "Network attendees per event", bars: mix.networkPerEvent },
        { kind: "bars", id: "attendee-format", title: "In person and virtual", bars: sumBy(listed, (e) => (isVirtualEvent(e) ? "Virtual" : "In person"), index.listed) },
        { kind: "bars", id: "attendee-city", title: "Attendees per city", bars: sumBy(listed, (e) => eventCity(e.location), index.listed) },
        { kind: "bars", id: "attendee-partner", title: "Attendees per partner", bars: sumBy(listed.filter(hasPartner), (e) => e.partners[0] ?? "", index.listed) },
      ];
    },
    funnel: () => {
      const mine = selected ? funnelRows.filter((r) => chart.bucketOf(r.event.start) === selected) : funnelRows;
      const sum = funnelSummary(mine);
      const conv = (c: { events: number; rate: number | null }, of: string) => (c.rate == null ? `No event has both steps yet` : `${pct(c.rate)} of ${of} · ${c.events} event${c.events === 1 ? "" : "s"}`);
      const recorded = mine.filter((r) => r.target + r.invited + r.outreach + r.accepted + r.attended + r.followUp > 0).sort((a, b) => b.event.start.localeCompare(a.event.start));
      const share = (value: number, of: number) => (value > 0 && of > 0 ? pct(value / of) : undefined);
      const flow = (r: (typeof mine)[number]): FlowRow => {
        const step = (label: string, value: number, color: string, rate?: string): FlowStep => ({ label, value, color, ...(rate ? { rate } : {}) });
        return { id: r.event.urid, name: r.event.name, date: shortDate(r.event.start), steps: [
          step("Targeted", r.target, "purple"), step("Invited", r.invited, "slate"), step("Sent", r.outreach, "blue", share(r.outreach, r.invited)),
          step("Accepted", r.accepted, "amber", share(r.accepted, r.invited)), step("Attended", r.attended, "emerald", share(r.attended, r.accepted)),
          step("Followed up", r.followUp, "teal", share(r.followUp, r.attended)),
        ] };
      };
      const target = stepOf(sum, "Targeted capacity");
      return [
        { kind: "funnel", id: "funnel", title: "Funnel", footer: `${sum.events} completed or planned events. Each percentage uses only events that recorded both steps.`, stages: [
          { label: "Targeted capacity", value: target.events ? target.value : null, note: target.events ? `${target.events} event${target.events === 1 ? "" : "s"} with a target` : "No targets entered yet", color: "purple" },
          { label: "Invited", value: stepOf(sum, "Invited").value, note: `${stepOf(sum, "Invited").events} events with an invite list`, color: "slate" },
          { label: "Outreach sent", value: stepOf(sum, "Outreach sent").value, note: conv(sum.reached, "invited"), color: "blue" },
          { label: "Accepted", value: stepOf(sum, "Accepted").value, note: conv(sum.acceptance, "invited"), color: "amber" },
          { label: "Attended", value: stepOf(sum, "Attended").value, note: conv(sum.showUp, "accepted"), color: "emerald" },
          { label: "Follow-up sent", value: stepOf(sum, "Follow-up sent").value, note: conv(sum.followedUp, "attended"), color: "teal" },
        ] },
        { kind: "bars", id: "funnel-tracking", title: "Events with each step recorded", bars: [
          ...sum.steps.map((x) => ({ label: x.step === "Invited" ? "Invite list" : x.step === "Accepted" ? "Accepts" : x.step === "Attended" ? "Attendance" : x.step, value: x.events })),
          { label: "Estimated attendance only", value: sum.estimatedOnly },
        ] },
        { kind: "bars", id: "funnel-estimated", title: "Estimated attendance, no attendee list", bars: mine.filter((r) => r.estimated > 0).map((r) => ({ label: r.event.name, value: r.estimated })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)) },
        { kind: "flow", id: "funnel-events", title: "Conversion per event", rows: recorded.map(flow), empty: "No invites, accepts, attendance or follow-up recorded in this period." },
      ];
    },
    outreach: () => {
      const shownWeeks = (list: PlannerEvent[]) => list.filter((e) => outreachBars.bucketOf(e.start) != null);
      const mine = outreachSummary(campaigns, sends, (d) => (selected ? outreachBars.bucketOf(d) === selected : outreachBars.bucketOf(d) != null));
      const done = shownWeeks(past).sort(byNewest), next = shownWeeks(planned).sort(bySoonest);
      const doneOut = campaignCoverage(done, campaigns, "Demand", sends), doneFollow = campaignCoverage(done, campaigns, "Follow-up", sends);
      const nextOut = campaignCoverage(next, campaigns, "Demand", sends);
      const meta = (e: PlannerEvent) => [shortDate(e.start), eventCity(e.location)].filter(Boolean).join(" · ");
      const head = (c: typeof doneOut, what: string): CampaignHeadline => ({
        value: pct(c.rate), label: `${c.covered} of ${c.total} with ${what}`, detail: `${c.sent.toLocaleString()} sent · ${c.people.toLocaleString()} people on campaigns`,
      });
      return [
        { kind: "bars", id: "sent-campaign", title: "Top campaigns by messages sent", bars: mine.sentPerCampaign },
        { kind: "campaigns", id: "completed-campaigns", title: "Completed events: outreach and follow-up", wide: false, headlines: [head(doneOut, "outreach"), head(doneFollow, "follow-up")],
          rows: doneOut.rows.map((r, i) => ({ id: r.event.urid, name: r.event.name, meta: meta(r.event), lines: [...r.campaigns, ...(doneFollow.rows[i]?.campaigns ?? [])], expect: ["Demand", "Follow-up"] })),
          empty: "No completed events in this period." },
        { kind: "campaigns", id: "planned-campaigns", title: "Planned events: outreach", wide: false, headlines: [head(nextOut, "outreach")],
          rows: nextOut.rows.map((r) => ({ id: r.event.urid, name: r.event.name, meta: meta(r.event), lines: r.campaigns, expect: ["Demand"] })),
          empty: "No planned events in this period." },
      ];
    },
  };
  const cards = details[view]();
  const open = cards.find((c): c is Extract<DetailCard, { kind: "bars" | "split" }> => (c.kind === "bars" || c.kind === "split") && c.id === expanded);

  const wait = (value: string | number) => (isLoading ? "…" : value);
  const waitOutreach = (value: string | number) => (outreachQ.isError ? "—" : outreachQ.isLoading ? "…" : value);
  const tiles: { view: EventView; stats: TileStat[]; hint: string }[] = [
    { view: "events", stats: [{ value: wait(metrics.past.completed), label: "completed" }, { value: wait(metrics.planning.total), label: "planned" }],
      hint: `${metrics.planning.confirmed} confirmed · ${metrics.planning.considering} considering` },
    { view: "partners", stats: [{ value: wait(partnerNames.size), label: "partners" }, { value: wait(partnerAll.length), label: "events" }],
      hint: `${windows.past.filter(hasPartner).length} completed · ${windows.planned.filter(hasPartner).length} planned` },
    { view: "portcos", stats: [{ value: wait(pct(metrics.coverage.rate)), label: "of active PortCos" }],
      hint: `${metrics.coverage.covered} of ${metrics.coverage.total} · completed or planned` },
    { view: "people", stats: [{ value: wait(mixAll.total.toLocaleString()), label: "people" }, { value: wait(pct(mixAll.rate)), label: "in network" }],
      hint: `${mixAll.prospects.toLocaleString()} prospects · ${mixAll.fresh.toLocaleString()} new · 12 months` },
    { view: "funnel", stats: [{ value: waitOutreach(stepOf(funnelAll, "Invited").value.toLocaleString()), label: "invited" }, { value: wait(stepOf(funnelAll, "Attended").value.toLocaleString()), label: "attended" }],
      hint: `${pct(funnelAll.acceptance.rate)} accepted · ${pct(funnelAll.showUp.rate)} showed up` },
    { view: "outreach", stats: [{ value: waitOutreach(outreachAll.demand.length + outreachAll.followUp.length), label: "campaigns" }, { value: waitOutreach(outreachAll.sent.toLocaleString()), label: "sent" }],
      hint: outreachQ.isError ? "Campaigns are unavailable right now" : `${outreachAll.demand.length} demand · ${outreachAll.followUp.length} follow-up · ±60 days` },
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
                  {isLoading ? "Loading…" : `${view === "funnel" ? "" : `${chartTotal.toLocaleString()} · `}${scopeLabel} · click a ${period} to focus`}
                </p>
              </div>
              {month != null && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setMonth(null)}>Whole period</Button>}
            </div>
            <div className="relative mt-1 min-h-[200px] flex-1">
              <div className="absolute inset-0">
                <ViewBars chart={chart} series={shown} month={month} onMonth={setMonth} />
              </div>
            </div>
            <ViewLegend chart={chart} off={off} onToggle={toggleSeries} />
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="flex h-full flex-col gap-2 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-foreground">Key metrics</h2>
              <p className="truncate text-[11px] text-muted-foreground">Click a tile to change the chart</p>
            </div>
            <div className="grid flex-1 auto-rows-fr grid-cols-2 gap-2">
              {tiles.map((t) => <MetricTile key={t.view} label={VIEW_LABELS[t.view]} stats={t.stats} hint={t.hint} active={view === t.view} onClick={() => onView(t.view)} />)}
            </div>
          </CardContent>
        </Card>
      </div>
      <section aria-label={`${VIEW_LABELS[view]} details`} className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="font-display text-base font-semibold text-foreground">{VIEW_LABELS[view]}</h2>
          <p className="text-xs text-muted-foreground">{month == null ? "Whole period" : scopeLabel}</p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => c.kind === "flow" ? <EventFlowCard key={c.id} title={c.title} rows={c.rows} empty={c.empty} />
            : c.kind === "campaigns" ? <CampaignEventsCard key={c.id} title={c.title} headlines={c.headlines} rows={c.rows} empty={c.empty} wide={c.wide} />
            : c.kind === "funnel" ? <FunnelCard key={c.id} title={c.title} stages={c.stages} footer={c.footer} /> : c.kind === "list"
            ? <ListCard key={c.id} title={c.title} rows={c.rows} empty={c.empty} {...(c.headline ? { headline: c.headline } : {})} />
            : (
              <BreakdownCard key={c.id} title={c.title} count={c.bars.length} split={c.kind === "split"} onExpand={() => setExpanded(c.id)}>
                {c.kind === "split"
                  ? <SplitBarList bars={c.bars.slice(0, CARD_LIMIT)} {...(c.colorFor ? { colorFor: c.colorFor } : {})} />
                  : <BarList bars={c.bars.slice(0, CARD_LIMIT)} {...(c.colorFor ? { colorFor: c.colorFor } : {})} />}
              </BreakdownCard>
            ))}
        </div>
      </section>
      <Dialog open={!!open} onOpenChange={(o) => !o && setExpanded(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{open?.title} · {scopeLabel}</DialogTitle></DialogHeader>
          {open?.kind === "split" && <><SplitKey /><SplitBarList bars={open.bars} {...(open.colorFor ? { colorFor: open.colorFor } : {})} /></>}
          {open?.kind === "bars" && <BarList bars={open.bars} {...(open.colorFor ? { colorFor: open.colorFor } : {})} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
