import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import { seriesCount, type ActivitySeries, type MonthlyPoint } from "@/lib/dashboard-activity";

interface Props {
  monthly: MonthlyPoint[];
  scopeLabel: string;
  /** Chart (and month, when a bar was clicked) whose records are listed beside the charts. */
  selected?: { series: ActivitySeries; month: string | null };
  onSelect?: (next: { series: ActivitySeries; month: string | null }) => void;
}

type BarKey = "introductions" | "events" | "workstreams" | "gtm" | "bd";
interface BarDef { key: BarKey; label: string; color: string }

/** One chart per PortDev signal; GTM and BD activity share a chart in two tones of one color. */
export const ACTIVITY_SERIES: { key: ActivitySeries; label: string; bars: BarDef[] }[] = [
  { key: "introductions", label: "Introductions", bars: [{ key: "introductions", label: "Introductions", color: "oklch(0.62 0.14 300)" }] },
  { key: "events", label: "Event participation", bars: [{ key: "events", label: "Events", color: "oklch(0.7 0.16 60)" }] },
  { key: "workstreams", label: "Workstreams", bars: [{ key: "workstreams", label: "Workstreams with activity", color: "oklch(0.68 0.15 128)" }] },
  {
    key: "activity",
    label: "Activity",
    bars: [
      { key: "gtm", label: "Go-to-market", color: "oklch(0.55 0.16 250)" },
      { key: "bd", label: "Business development", color: "oklch(0.78 0.1 250)" },
    ],
  },
];

function MiniChart({ data, series, label, bars, selectedMonth, onPick }: {
  data: MonthlyPoint[];
  series: ActivitySeries;
  label: string;
  bars: BarDef[];
  /** undefined: this chart is not the selected one; null: selected, all months. */
  selectedMonth?: string | null;
  onPick?: (month: string | null) => void;
}) {
  const total = data.reduce((s, d) => s + seriesCount(d, series), 0);
  const on = selectedMonth !== undefined;
  return (
    <Card className={`border-border ${on ? "ring-2 ring-primary/60" : ""}`}>
      <CardContent className="p-3">
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
            {onPick ? (
              <button
                type="button"
                aria-pressed={on}
                title={`List ${label.toLowerCase()} beside the charts`}
                onClick={() => onPick(null)}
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
          <p className="text-sm font-semibold tabular-nums text-foreground">{total}</p>
        </div>
        <div className="h-[104px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 2, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={{ fontSize: 9, fill: "var(--muted-foreground)" }} interval={0} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 9, fill: "var(--muted-foreground)" }} allowDecimals={false} tickLine={false} axisLine={false} width={34} />
              <Tooltip
                cursor={{ fill: "var(--accent)", fillOpacity: 0.4 }}
                contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }}
              />
              {bars.map((b, i) => (
                <Bar
                  key={b.key}
                  dataKey={b.key}
                  name={b.label}
                  stackId="a"
                  radius={i === bars.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                  fill={b.color}
                  {...(onPick ? { cursor: "pointer", onClick: (d: { payload?: MonthlyPoint }) => onPick(d.payload?.month ?? null) } : {})}
                >
                  {data.map((d) => (
                    <Cell key={d.month} fill={b.color} fillOpacity={selectedMonth && selectedMonth !== d.month ? 0.35 : 1} />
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

/** Four stacked monthly charts; clicking a title or a bar picks what the detail pane lists. */
export function ActivityCharts({ monthly, scopeLabel, selected, onSelect }: Props) {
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
            data={monthly}
            series={s.key}
            label={s.label}
            bars={s.bars}
            {...(selected?.series === s.key ? { selectedMonth: selected.month } : {})}
            {...(onSelect ? { onPick: (month: string | null) => onSelect({ series: s.key, month }) } : {})}
          />
        ))}
      </div>
    </section>
  );
}
