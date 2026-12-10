import { useMemo, useState } from "react";
import { ArrowRight, Loader2, UserRound } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CompanyLogo } from "@/components/dashboard/WorkstreamSummary";
import { ACTIVITY_SERIES, periodChoices, resolvePeriod, type ActivitySelection } from "@/components/dashboard/ActivityCharts";
import {
  periodCount, periodDetails, sortActivityDetails,
  type ActivityDetail, type ActivityDetailSort, type ActivityPeriod, type ScopeActivity,
} from "@/lib/dashboard-activity";

export type { ActivitySelection };

const MAX_ROWS = 200;
const HEAD = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";
const LOGO = "shrink-0 [&>span]:h-6 [&>span]:w-6 [&_img]:h-full [&_img]:w-full";
const WINDOW_TEXT: Record<string, string> = { t90: "the last 90 days", ttm: "the last 12 months", all: "all time" };

function Tile({ label, value, sub, on, onClick }: { label: string; value: number; sub?: string | undefined; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-w-0 rounded-md border px-2.5 py-2 text-left ${on ? "border-primary bg-accent ring-1 ring-primary/50" : "border-border hover:bg-accent/40"}`}
    >
      <span className={`block truncate ${HEAD}`}>{label}</span>
      <span className="mt-0.5 block font-display text-xl font-semibold leading-none tabular-nums text-foreground">{value}</span>
      {sub && <span className="mt-1 block truncate text-[10px] tabular-nums text-muted-foreground">{sub}</span>}
    </button>
  );
}

/** Portfolio company → who it was introduced to, with what the record says underneath. */
function IntroRow({ d, company, website }: { d: ActivityDetail; company: string; website: string }) {
  const intro = d.intro!;
  const to = [intro.person, intro.company].filter(Boolean).join(" at ");
  return (
    <>
      <span className="mt-0.5 flex shrink-0 items-center gap-1">
        <span className={LOGO} title={company || undefined}><CompanyLogo name={company || "?"} website={website} /></span>
        <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden />
        {intro.company ? (
          <span className={LOGO} title={intro.company}><CompanyLogo name={intro.company} website={intro.website} /></span>
        ) : (
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-dashed border-border bg-muted/40 text-[9px] font-semibold text-muted-foreground" title={intro.person || "Person not recorded"}>
            {intro.person ? intro.person.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() : <UserRound className="h-3 w-3" aria-hidden />}
          </span>
        )}
      </span>
      <span className="min-w-0">
        <span className="line-clamp-2 text-xs leading-snug text-foreground">
          <span className="font-semibold">{company || "Portfolio company"}</span>{" "}
          {to ? <>introduced to <span className="font-medium">{to}</span></> : <span className="text-muted-foreground">introduction — person not recorded</span>}
        </span>
        <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          <span className="tabular-nums">{d.date || "No date"}</span>{intro.note ? ` · ${intro.note}` : ""}
        </span>
      </span>
    </>
  );
}

/** Numbers for the chart that was clicked on top (click one to change the period); below, the records behind it. */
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
  const { series } = selection;
  const period = resolvePeriod(activity, selection.period);
  const newest = useMemo(() => periodDetails(activity, series, period), [activity, series, period]);
  const canSort = { owner: newest.some((d) => d.owner), priority: newest.some((d) => d.priority) };
  const activeSort: ActivityDetailSort = sort !== "newest" && canSort[sort] ? sort : "newest";
  const items = useMemo(() => sortActivityDetails(newest, activeSort), [newest, activeSort]);

  const label = ACTIVITY_SERIES.find((s) => s.key === series)?.label ?? "";
  const choices = periodChoices(activity, period);
  const split = (p: ActivityPeriod) => {
    if (series !== "activity") return undefined;
    const point = activity.monthly.find((m) => m.month === p);
    const k = p as "t90" | "ttm" | "all";
    return point ? `${point.gtm} GTM · ${point.bd} BD` : `${activity.gtm[k]} GTM · ${activity.bd[k]} BD`;
  };
  const periodText = WINDOW_TEXT[period] ?? choices[0]?.label ?? "";

  return (
    <Card className="flex h-full min-h-0 flex-col border-border">
      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        <div className="border-b border-border p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label={`${label} period`}>
            {choices.map((c) => (
              <Tile key={c.value} label={c.label} value={periodCount(activity, series, c.value)} sub={split(c.value)} on={c.value === period} onClick={() => onSelect({ series, period: c.value })} />
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
          <h3 className="min-w-0 truncate font-display text-sm font-semibold text-foreground">
            {label} <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{items.length} · {periodText}</span>
          </h3>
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
            <p className="px-3 py-6 text-xs text-muted-foreground">Nothing recorded in {periodText}.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.slice(0, MAX_ROWS).map((d, i) => {
                const company = d.companyKey ? nameOf(d.companyKey) : "";
                const website = d.companyKey ? websiteOf(d.companyKey) : "";
                const body = d.intro ? (
                  <IntroRow d={d} company={company} website={website} />
                ) : (
                  <>
                    <span className={`mt-0.5 ${LOGO}`} title={company || undefined}>
                      <CompanyLogo name={company || d.title} website={website} />
                    </span>
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-xs font-medium leading-snug text-foreground">{d.title}</span>
                      <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                        <span className="tabular-nums">{d.date || "No date"}</span>{d.sub ? ` · ${d.sub}` : ""}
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
            <p className="px-3 py-2 text-[11px] text-muted-foreground">Showing the first {MAX_ROWS} of {items.length}. Pick a month to see fewer.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
