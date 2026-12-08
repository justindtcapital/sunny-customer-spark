import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, ExternalLink, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { listExternalDashboardsFn } from "@/utils/external-dashboards.functions";
import { ManageExternalDashboard, copyExternalLink, externalDashboardsKey } from "./ManageExternalDashboard";

/** Team-only list of external dashboards under the main dashboard tiles. */
export function ExternalDashboardsSection() {
  const list = useServerFn(listExternalDashboardsFn);
  const { data, isPending, isError } = useQuery({ queryKey: externalDashboardsKey, queryFn: () => list() });
  const [manage, setManage] = useState<{ id?: string } | null>(null);
  const dashboards = data?.dashboards ?? [];
  return <section className="space-y-3" aria-label="External dashboards">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">External dashboards</h2>
        <p className="mt-1 text-sm text-muted-foreground">Private, single-purpose pages for named people outside the team. Viewers see nothing else in Venture Pulse.</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => setManage({})}><Plus className="mr-1.5 h-4 w-4" />New external dashboard</Button>
    </div>
    {isPending ? <p className="text-sm text-muted-foreground">Loading…</p>
      : isError || data?.error ? <p className="text-sm text-muted-foreground">External dashboards unavailable.</p>
      : !dashboards.length ? <p className="text-sm text-muted-foreground">No external dashboards yet.</p>
      : <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">{dashboards.map((d) => <Card key={d.id} className="relative border-border transition-colors hover:border-primary/50"><CardContent className="flex h-full flex-col gap-3 p-5">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 truncate font-display text-lg font-semibold text-foreground"><Link to="/d/$token" params={{ token: d.token }} className="after:absolute after:inset-0 hover:underline">{d.title}</Link></h3>
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${d.active ? "border-border bg-muted text-foreground" : "border-border text-muted-foreground"}`}>{d.active ? "On" : "Off"}</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{d.audience ? `For ${d.audience}` : "Audience not set"}</p>
        </div>
        <p className="text-xs text-muted-foreground">
          {d.companies.length} {d.companies.length === 1 ? "company" : "companies"} · {d.viewers.length ? d.viewers.join("; ") : "no viewers yet"}
        </p>
        <div className="relative z-10 mt-auto flex flex-wrap gap-1.5">
          <Button variant="outline" size="sm" onClick={() => void copyExternalLink(d.token)}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy link</Button>
          <Button variant="outline" size="sm" asChild><Link to="/d/$token" params={{ token: d.token }}><ExternalLink className="mr-1.5 h-3.5 w-3.5" />Open</Link></Button>
          <Button variant="outline" size="sm" onClick={() => setManage({ id: d.id })}><Settings2 className="mr-1.5 h-3.5 w-3.5" />Manage</Button>
        </div>
      </CardContent></Card>)}</div>}
    {manage && <ManageExternalDashboard {...(manage.id ? { id: manage.id } : {})} onClose={() => setManage(null)} />}
  </section>;
}
