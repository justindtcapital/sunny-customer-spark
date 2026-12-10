import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import type { ActivitySeries, MonthlyPoint } from "@/lib/dashboard-activity";

interface Props {
  monthly: MonthlyPoint[];
  scopeLabel: string;
  /** Two-up grid for a narrow column. */
  twoUp?: boolean;
  /** Chart (and month, when a bar was clicked) whose records are listed beside the charts. */
  selected?: { series: ActivitySeries; month: string | null };
  onSelect?: (next: { series: ActivitySeries; month: string | null }) => void;
}

const SERIES: { key: ActivitySeries; label: string; color: string }[] = [
  { key: "introductions", label: "Introductions", color: "oklch(0.62 0.14 300)" },
  { key: "connections", label: "New connections", color: "oklch(0.68 0.15 128)" },
  { key: "interactions", label: "Interactions", color: "oklch(0.65 0.15 250)" },
  { key: "events", label: "Events", color: "oklch(0.7 0.16 60)" },
];

function MiniChart({
  data,
  dataKey,
  label,
  color,
  selectedMonth,
  onPick,
}: {
  data: MonthlyPoint[];
  dataKey: string;
  label: string;
  color: string;
  /** undefined: this chart is not the selected one; null: selected, all months. */
  selectedMonth?: string | null;
  onPick?: (month: string | null) => void;
}) {
  const total = useMemo(
    () => data.reduce((s, d) => s + ((d[dataKey as keyof MonthlyPoint] as number) || 0), 0),
    [data, dataKey],
  );

  return (
    <Card className={`border-border ${selectedMonth !== undefined ? "ring-2 ring-primary/60" : ""}`}>
      <CardContent className="p-3">
        <div className="flex items-baseline justify-between mb-1">
          {onPick ? (
            <button
              type="button"
              aria-pressed={selectedMonth !== undefined}
              title={`List ${label.toLowerCase()} beside the charts`}
              onClick={() => onPick(null)}
              className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground hover:text-foreground"
            >
              {label}
            </button>
          ) : (
            <p className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
              {label}
            </p>
          )}
          <p className="text-sm font-semibold tabular-nums text-foreground">{total}</p>
        </div>
        <div className="h-[110px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 2, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                interval={1}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                width={34}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 11,
                }}
              />
              <Bar
                dataKey={dataKey}
                radius={[3, 3, 0, 0]}
                fill={color}
                {...(onPick ? { cursor: "pointer", onClick: (d: { payload?: MonthlyPoint }) => onPick(d.payload?.month ?? null) } : {})}
              >
                {data.map((d) => (
                  <Cell key={d.month} fill={color} fillOpacity={selectedMonth && selectedMonth !== d.month ? 0.35 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

export function ActivityCharts({ monthly, scopeLabel, twoUp = false, selected, onSelect }: Props) {
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-sm font-semibold text-foreground">
          Activity — last 12 months
        </h2>
        <p className="text-xs text-muted-foreground">{scopeLabel}</p>
      </div>
      <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${twoUp ? "" : "xl:grid-cols-4"}`}>
        {SERIES.map((s) => (
          <MiniChart
            key={s.key}
            data={monthly}
            dataKey={String(s.key)}
            label={s.label}
            color={s.color}
            {...(selected?.series === s.key ? { selectedMonth: selected.month } : {})}
            {...(onSelect ? { onPick: (month: string | null) => onSelect({ series: s.key, month }) } : {})}
          />
        ))}
      </div>
    </section>
  );
}
