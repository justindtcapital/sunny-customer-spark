import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import { periodMonths, seriesCount, type ActivityPeriod, type ActivitySeries, type MonthlyPoint, type ScopeActivity } from "@/lib/dashboard-activity";

/** The chart being listed and its period; a null period means the latest month. */
export interface ActivitySelection { series: ActivitySeries; period: ActivityPeriod | null }

interface Props {
  activity: ScopeActivity;
  scopeLabel: string;
  selected?: ActivitySelection;
  onSelect?: (next: ActivitySelection) => void;
}

type BarKey = "introductions" | "events" | "workstreams" | "gtm" | "bd";
interface BarDef { key: BarKey; label: string; color: string }

/** One chart per PortDev signal; GTM and BD activity share a chart in two tones of one color. */
export const ACTIVITY_SERIES: { key: ActivitySeries; label: string; bars: BarDef[] }[] = [
  { key: "introductions", label: "Introductions", bars: [{ key: "introductions", label: "Introductions", color: "oklch(0.62 0.14 300)" }] },
  { key: "events", label: "Event participation", bars: [{ key: "events", label: "Events", color: "oklch(0.7 0.16 60)" }] },
  { key: "workstreams", label: "Active workstreams", bars: [{ key: "workstreams", label: "Workstreams with activity", color: "oklch(0.68 0.15 128)" }] },
  {
    key: "activity",
    label: "Activity",
    bars: [
      { key: "gtm", label: "Go-to-market", color: "oklch(0.55 0.16 250)" },
      { key: "bd", label: "Business development", color: "oklch(0.78 0.1 250)" },
    ],
  },
];

/** The month to show when a chart is picked without one: the latest. */
export function resolvePeriod(activity: ScopeActivity, period: ActivityPeriod | null): ActivityPeriod {
  return period ?? activity.monthly[activity.monthly.length - 1]?.month ?? "ttm";
}

/** The month choice plus the three rolling windows, shared by the charts and the detail pane. */
export function periodChoices(activity: ScopeActivity, period: ActivityPeriod): { value: ActivityPeriod; label: string }[] {
  const latest = activity.monthly[activity.monthly.length - 1];
  const month = activity.monthly.find((m) => m.month === period) ?? latest;
  return [
    ...(month ? [{ value: month.month, label: month.label }] : []),
    { value: "t90", label: "90 days" },
    { value: "ttm", label: "12 months" },
    { value: "all", label: "All time" },
  ];
}

function MiniChart({ activity, series, label, bars, period, onPick }: {
  activity: ScopeActivity;
  series: ActivitySeries;
  label: string;
  bars: BarDef[];
  /** undefined: this chart is not the selected one. */
  period?: ActivityPeriod;
  onPick?: (period: ActivityPeriod | null) => void;
}) {
  const data = activity.monthly;
  const total = data.reduce((s, d) => s + seriesCount(d, series), 0);
  const on = period !== undefined;
  const lit = on ? periodMonths(activity, period) : null;
  return (
    <Card
      className={`border-border ${onPick ? "cursor-pointer" : ""} ${on ? "ring-2 ring-primary/60" : "hover:border-primary/40"}`}
      {...(onPick ? { onClick: () => { if (!on) onPick(null); } } : {})}
    >
      <CardContent className="p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
            {onPick ? (
              <button
                type="button"
                aria-pressed={on}
                title={`Show ${label.toLowerCase()} beside the charts`}
                onClick={(e) => { e.stopPropagation(); onPick(null); }}
                className={`text-[10px] font-semibold uppercase tracking-wider hover:text-foreground ${on ? "text-foreground" : "text-muted-foreground"}`}
              >
                {label}
              </button>
            ) : (
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
            )}
            {bars.length > 1 && bars.map((b) => (
              <span key={b.key} className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <span className="h-2 w-2 rounded-sm" style={{ background: b.color }} aria-hidden /> {b.label}
              </span>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {on && onPick && (
              <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label={`${label} period`}>
                {periodChoices(activity, period).map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={c.value === period}
                    onClick={(e) => { e.stopPropagation(); onPick(c.value); }}
                    className={`border-l border-border px-1.5 py-0.5 text-[10px] font-medium first:border-l-0 ${c.value === period ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
            <p className="text-sm font-semibold tabular-nums text-foreground" title="Last 12 months">{total}</p>
          </div>
        </div>
        <div className="h-[104px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 4, right: 2, left: -8, bottom: 0 }}
              {...(onPick ? {
                // Clicking anywhere in a month's column picks that month.
                onClick: (state: { activeLabel?: string | number } | null, e: { stopPropagation?: () => void } | undefined) => {
                  const month = data.find((d) => d.label === state?.activeLabel)?.month;
                  if (!month) return;
                  e?.stopPropagation?.();
                  onPick(month);
                },
              } : {})}
            >
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={{ fontSize: 9, fill: "var(--muted-foreground)" }} interval={0} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 9, fill: "var(--muted-foreground)" }} allowDecimals={false} tickLine={false} axisLine={false} width={34} />
              <Tooltip
                cursor={{ fill: "var(--accent)", fillOpacity: 0.4 }}
                contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }}
              />
              {bars.map((b, i) => (
                <Bar key={b.key} dataKey={b.key} name={b.label} stackId="a" radius={i === bars.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]} fill={b.color} {...(onPick ? { cursor: "pointer" } : {})}>
                  {data.map((d) => (
                    <Cell key={d.month} fill={b.color} fillOpacity={lit && !lit.has(d.month) ? 0.35 : 1} />
                  ))}
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

/** Four stacked monthly charts; clicking one lists its latest month beside it, a bar picks that month. */
export function ActivityCharts({ activity, scopeLabel, selected, onSelect }: Props) {
  return (
    <section className="space-y-2">
      <div className="flex h-5 items-baseline justify-between gap-3">
        <h2 className="font-display text-sm font-semibold text-foreground">Activity — last 12 months</h2>
        <p className="truncate text-xs text-muted-foreground">{scopeLabel}</p>
      </div>
      <div className="grid grid-cols-1 gap-3">
        {ACTIVITY_SERIES.map((s) => (
          <MiniChart
            key={s.key}
            activity={activity}
            series={s.key}
            label={s.label}
            bars={s.bars}
            {...(selected?.series === s.key ? { period: resolvePeriod(activity, selected.period) } : {})}
            {...(onSelect ? { onPick: (period: ActivityPeriod | null) => onSelect({ series: s.key, period }) } : {})}
          />
        ))}
      </div>
    </section>
  );
}
