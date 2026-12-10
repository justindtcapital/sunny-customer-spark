import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CompanyLogo } from "@/components/dashboard/WorkstreamSummary";
import { ACTIVITY_SERIES } from "@/components/dashboard/ActivityCharts";
import {
  activityDetails, seriesCount, seriesWindow, sortActivityDetails,
  type ActivityDetailSort, type ActivitySeries, type ScopeActivity,
} from "@/lib/dashboard-activity";

export interface ActivitySelection { series: ActivitySeries; month: string | null }

const MAX_ROWS = 200;
const HEAD = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";

function Tile({ label, value, sub, strong }: { label: string; value: number; sub?: string | undefined; strong?: boolean }) {
  return (
    <div className={`min-w-0 rounded-md border px-2.5 py-2 ${strong ? "border-primary/50 bg-accent" : "border-border"}`}>
      <p className={`truncate ${HEAD}`}>{label}</p>
      <p className="mt-0.5 font-display text-xl font-semibold leading-none tabular-nums text-foreground">{value}</p>
      {sub && <p className="mt-1 truncate text-[10px] tabular-nums text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** Numbers for the chart (and month) that was clicked on top; below, the records behind them. */
export function ActivityDetailPane({ activity, selection, onSelect, loading = false, nameOf, websiteOf, onOpenCompany }: {
  activity: ScopeActivity;
  selection: ActivitySelection;
  onSelect: (next: ActivitySelection) => void;
  /** Workstreams or activities are still arriving. */
  loading?: boolean;
  nameOf: (companyKey: string) => string;
  websiteOf: (companyKey: string) => string;
  onOpenCompany: (companyKey: string) => void;
}) {
  const [sort, setSort] = useState<ActivityDetailSort>("newest");
  const newest = useMemo(() => activityDetails(activity.details, selection.series, selection.month), [activity.details, selection]);
  const canSort = { owner: newest.some((d) => d.owner), priority: newest.some((d) => d.priority) };
  const activeSort: ActivityDetailSort = sort !== "newest" && canSort[sort] ? sort : "newest";
  const items = useMemo(() => sortActivityDetails(newest, activeSort), [newest, activeSort]);

  const label = ACTIVITY_SERIES.find((s) => s.key === selection.series)?.label ?? "";
  const isActivity = selection.series === "activity";
  const window = seriesWindow(activity, selection.series);
  const split = (k: "t90" | "ttm" | "all") => (isActivity ? `${activity.gtm[k]} GTM · ${activity.bd[k]} BD` : undefined);
  const point = selection.month ? activity.monthly.find((m) => m.month === selection.month) : undefined;

  return (
    <Card className="flex h-full min-h-0 flex-col border-border">
      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Chart shown in this pane">
            {ACTIVITY_SERIES.map((s) => {
              const on = s.key === selection.series;
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onSelect({ series: s.key, month: null })}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground"}`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
          <div className={`grid gap-2 ${point ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
            {point && (
              <Tile strong label={point.label} value={seriesCount(point, selection.series)} sub={isActivity ? `${point.gtm} GTM · ${point.bd} BD` : undefined} />
            )}
            <Tile label="90 days" value={window.t90} sub={split("t90")} />
            <Tile label="12 months" value={window.ttm} sub={split("ttm")} />
            <Tile label="All time" value={window.all} sub={split("all")} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <h3 className="truncate font-display text-sm font-semibold text-foreground">
              {label} <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{items.length}</span>
            </h3>
            {point ? (
              <button type="button" onClick={() => onSelect({ series: selection.series, month: null })} className="shrink-0 text-[11px] font-medium text-primary hover:underline">
                {point.label} · show all 12 months
              </button>
            ) : (
              <span className="shrink-0 text-[11px] text-muted-foreground">Last 12 months</span>
            )}
          </div>
          {(canSort.owner || canSort.priority) && (
            <Select value={activeSort} onValueChange={(v) => setSort(v as ActivityDetailSort)}>
              <SelectTrigger className="h-7 w-[130px] shrink-0 text-[11px]" aria-label="Sort the list"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest first</SelectItem>
                {canSort.priority && <SelectItem value="priority">By priority</SelectItem>}
                {canSort.owner && <SelectItem value="owner">By owner</SelectItem>}
              </SelectContent>
            </Select>
          )}
        </div>
        <div className="max-h-[420px] min-h-0 flex-1 overflow-y-auto xl:max-h-none" aria-label={`${label} details`} role="region">
          {loading && items.length === 0 ? (
            <p className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p>
          ) : items.length === 0 ? (
            <p className="px-3 py-6 text-xs text-muted-foreground">Nothing recorded{point ? ` in ${point.label}` : " in the last 12 months"}.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.slice(0, MAX_ROWS).map((d, i) => {
                const company = d.companyKey ? nameOf(d.companyKey) : "";
                const body = (
                  <>
                    <span className="mt-0.5 shrink-0 [&>span]:h-6 [&>span]:w-6 [&_img]:h-full [&_img]:w-full" title={company || undefined}>
                      <CompanyLogo name={company || d.title} website={d.companyKey ? websiteOf(d.companyKey) : ""} />
                    </span>
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-xs font-medium leading-snug text-foreground">{d.title}</span>
                      <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                        <span className="tabular-nums">{d.date}</span>{d.sub ? ` · ${d.sub}` : ""}
                      </span>
                    </span>
                  </>
                );
                const cls = "grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-2 px-3 py-2 text-left";
                return (
                  <li key={`${d.date}:${d.title}:${i}`}>
                    {d.companyKey ? (
                      <button type="button" className={`${cls} hover:bg-accent/40`} onClick={() => onOpenCompany(d.companyKey!)}>{body}</button>
                    ) : (
                      <div className={cls}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {items.length > MAX_ROWS && (
            <p className="px-3 py-2 text-[11px] text-muted-foreground">Showing the first {MAX_ROWS} of {items.length}. Click a bar to see one month.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
