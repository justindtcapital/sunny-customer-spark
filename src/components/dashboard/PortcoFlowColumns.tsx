import { useMemo, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CompanyLogo } from "@/components/dashboard/WorkstreamSummary";
import { OwnerBadge, statusTone } from "@/components/portfolio/WorkstreamsPanel";
import { useAsanaActivities } from "@/lib/use-activities";
import { portCoKey } from "@/lib/portco-canonical";
import { sortWorkstreams, type WorkstreamSort } from "@/lib/portco-dashboard";
import { canonicalOwnerName } from "@/lib/user-ownership";
import { workstreamBarStatus, type Workstream } from "@/lib/workstream-parse";
import type { AsanaActivity } from "@/lib/types";

/** Long lists stay quick to scroll; the newest or highest-ranked rows come first. */
const MAX_ROWS = 150;

function Column({ title, count, control, loading, empty, children }: {
  title: string; count: number; control?: ReactNode; loading: boolean; empty: string; children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col" aria-label={title}>
      <div className="flex h-9 items-center justify-between gap-2 border-b border-border px-3">
        <h3 className="truncate font-display text-sm font-semibold text-foreground">
          {title} <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{count}</span>
        </h3>
        {control}
      </div>
      <div className="h-[420px] overflow-y-auto">
        {loading ? (
          <p className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p>
        ) : count === 0 ? (
          <p className="px-3 py-6 text-xs text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y divide-border">{children}</ul>
        )}
        {!loading && count > MAX_ROWS && (
          <p className="px-3 py-2 text-[11px] text-muted-foreground">Showing the first {MAX_ROWS} of {count}. Narrow the filters to see the rest.</p>
        )}
      </div>
    </section>
  );
}

function ActivityRows({ items, websiteOf }: { items: AsanaActivity[]; websiteOf: (companyKey: string) => string }) {
  return (
    <>
      {items.slice(0, MAX_ROWS).map((a, i) => (
        // Imported activity IDs can repeat, so the position keeps rows distinct.
        <li key={`${a.gid}:${i}`} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 px-3 py-2">
          {/* The company logo stands in for the bullet and the company name. */}
          <span className="mt-0.5 shrink-0 [&>span]:h-6 [&>span]:w-6 [&_img]:h-full [&_img]:w-full" title={a.company || undefined}>
            <CompanyLogo name={a.company || ""} website={websiteOf(portCoKey(a.company || ""))} />
          </span>
          <span className="min-w-0">
            <span className="line-clamp-2 text-xs font-medium leading-snug text-foreground">{a.name || "Untitled activity"}</span>
            <span className="mt-0.5 block truncate text-[11px] tabular-nums text-muted-foreground">
              {[a.date, canonicalOwnerName(a.owner) || a.owner].filter(Boolean).join(" · ")}
            </span>
          </span>
        </li>
      ))}
    </>
  );
}

/** Three scrolling columns for the companies in view: workstreams, GTM activity and BD activity. */
export function PortcoFlowColumns({ workstreams, workstreamsLoading, keys, websiteOf, scopeLabel, showCompany, onOpenCompany }: {
  /** Already limited to the companies in view (and any selected owners). */
  workstreams: Workstream[];
  workstreamsLoading: boolean;
  keys: Set<string>;
  websiteOf: (companyKey: string) => string;
  scopeLabel: string;
  showCompany: boolean;
  onOpenCompany: (companyKey: string) => void;
}) {
  const [sort, setSort] = useState<WorkstreamSort>("priority");
  const sorted = useMemo(() => sortWorkstreams(workstreams, sort), [workstreams, sort]);
  const { activities, loading } = useAsanaActivities();
  const { gtm, bd } = useMemo(() => {
    const inScope = activities
      .filter((a) => keys.has(portCoKey(a.company || "")))
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    return { gtm: inScope.filter((a) => a.track === "GTM"), bd: inScope.filter((a) => a.track !== "GTM") };
  }, [activities, keys]);

  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-sm font-semibold text-foreground">Workstreams and activity</h2>
        <p className="truncate text-xs text-muted-foreground">{scopeLabel}</p>
      </div>
      <Card className="border-border">
        <CardContent className="grid grid-cols-1 divide-y divide-border p-0 lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          <Column
            title="Workstreams"
            count={sorted.length}
            loading={workstreamsLoading}
            empty="No workstreams for these companies."
            control={
              <Select value={sort} onValueChange={(v) => setSort(v as WorkstreamSort)}>
                <SelectTrigger className="h-7 w-[150px] shrink-0 text-[11px]" aria-label="Sort workstreams"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="priority">Priority, then status</SelectItem>
                  <SelectItem value="status">Status, then priority</SelectItem>
                  <SelectItem value="company">Company A–Z</SelectItem>
                </SelectContent>
              </Select>
            }
          >
            {sorted.slice(0, MAX_ROWS).map((w) => {
              const status = workstreamBarStatus(w);
              return (
                <li key={w.gid}>
                  <button type="button" onClick={() => onOpenCompany(w.companyKey)} className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-2 px-3 py-2 text-left hover:bg-accent/40">
                    <span className="mt-0.5 shrink-0 [&>span]:h-6 [&>span]:w-6 [&_img]:h-full [&_img]:w-full">
                      <CompanyLogo name={w.company} website={websiteOf(w.companyKey)} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {showCompany && <span className="font-normal text-muted-foreground">{w.company} · </span>}
                        {w.name || w.rawName}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{w.segment === "Other" ? "" : w.segment}</span>
                        <Badge title="Work stream status" variant="outline" className={`text-[10px] ${statusTone(status)}`}>{status}</Badge>
                        <Badge title="Work stream priority" variant="outline" className="border-border bg-muted text-[10px] text-muted-foreground">{w.workstreamPriority || "Not set"}</Badge>
                        <OwnerBadge owner={w.owner} />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </Column>
          <Column title="Go-to-market activity" count={gtm.length} loading={loading} empty="No go-to-market activity on record.">
            <ActivityRows items={gtm} websiteOf={websiteOf} />
          </Column>
          <Column title="Business development activity" count={bd.length} loading={loading} empty="No business development activity on record.">
            <ActivityRows items={bd} websiteOf={websiteOf} />
          </Column>
        </CardContent>
      </Card>
    </section>
  );
}
