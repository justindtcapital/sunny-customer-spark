import { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { CompanyLogo } from "@/components/dashboard/WorkstreamSummary";
import { activityDetails, type ActivitySeries, type ScopeActivity } from "@/lib/dashboard-activity";

export interface ActivitySelection { series: ActivitySeries; month: string | null }

const ROWS: [ActivitySeries, string][] = [
  ["introductions", "Introductions"],
  ["connections", "New connections"],
  ["interactions", "Interactions"],
  ["events", "Events"],
];
const MAX_ROWS = 200;
const HEAD = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";

/** Activity totals on top; below, the people, companies or events behind the chart (or bar) that was clicked. */
export function ActivityDetailPane({ activity, selection, onSelect, nameOf, websiteOf, onOpenCompany }: {
  activity: ScopeActivity;
  selection: ActivitySelection;
  onSelect: (next: ActivitySelection) => void;
  nameOf: (companyKey: string) => string;
  websiteOf: (companyKey: string) => string;
  onOpenCompany: (companyKey: string) => void;
}) {
  const items = useMemo(() => activityDetails(activity.details, selection.series, selection.month), [activity.details, selection]);
  const label = ROWS.find(([k]) => k === selection.series)?.[1] ?? "";
  const monthLabel = selection.month ? activity.monthly.find((m) => m.month === selection.month)?.label : null;
  return (
    <Card className="flex h-full min-h-0 flex-col border-border">
      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        <div className="space-y-0.5 border-b border-border p-3">
          <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 px-1.5 pb-1">
            <span className={HEAD}>Activity</span>
            {["90d", "12mo", "All"].map((h) => <span key={h} className={`w-10 text-right ${HEAD}`}>{h}</span>)}
          </div>
          {ROWS.map(([key, name]) => {
            const w = activity[key];
            const on = selection.series === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => onSelect({ series: key, month: null })}
                className={`grid w-full grid-cols-[1fr_auto_auto_auto] items-baseline gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-accent/50 ${on ? "bg-accent" : ""}`}
              >
                <span className={`truncate ${on ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{name}</span>
                <span className="w-10 text-right font-semibold tabular-nums text-foreground">{w.t90}</span>
                <span className="w-10 text-right font-semibold tabular-nums text-foreground">{w.ttm}</span>
                <span className="w-10 text-right tabular-nums text-muted-foreground">{w.all}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-baseline justify-between gap-2 border-b border-border px-3 py-2">
          <h3 className="min-w-0 truncate font-display text-sm font-semibold text-foreground">
            {label} <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{items.length}</span>
          </h3>
          {monthLabel ? (
            <button type="button" onClick={() => onSelect({ series: selection.series, month: null })} className="shrink-0 text-[11px] font-medium text-primary hover:underline">
              {monthLabel} · show all 12 months
            </button>
          ) : (
            <span className="shrink-0 text-[11px] text-muted-foreground">Last 12 months</span>
          )}
        </div>
        <div className="max-h-[420px] min-h-0 flex-1 overflow-y-auto xl:max-h-none" aria-label={`${label} details`} role="region">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-xs text-muted-foreground">Nothing recorded{monthLabel ? ` in ${monthLabel}` : " in the last 12 months"}.</p>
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
                      <span className="block truncate text-xs font-medium text-foreground">{d.title}</span>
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
            <p className="px-3 py-2 text-[11px] text-muted-foreground">Showing the newest {MAX_ROWS} of {items.length}. Click a bar to see one month.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
