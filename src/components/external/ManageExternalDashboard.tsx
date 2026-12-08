import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchDellLeverageFn } from "@/utils/dell-leverage.functions";
import { listExternalDashboardsFn, saveExternalDashboardFn, type ExternalDashboardAdmin } from "@/utils/external-dashboards.functions";
import { isViewerEmail, normalizeViewerEmail, selectableCompanies } from "@/lib/external-dashboard";
import { portCoKey } from "@/lib/portco-canonical";

export const externalDashboardsKey = ["external-dashboards"];
export const externalLink = (token: string) => `${window.location.origin}/d/${token}`;

export async function copyExternalLink(token: string) {
  try { await navigator.clipboard.writeText(externalLink(token)); toast.success("Link copied"); }
  catch { toast.error("Couldn't copy the link"); }
}

const fieldLabel = (field: string) => field.replace(/^Dell /, "");

/**
 * Team-only panel for one external dashboard: title, audience, companies shown, allowed viewers,
 * on/off and recent viewer edits. Pass `token` or `id` of an existing dashboard, or neither to create one.
 */
export function ManageExternalDashboard({ token, id, onClose, onSaved }: { token?: string; id?: string; onClose: () => void; onSaved?: () => void }) {
  const queryClient = useQueryClient();
  const list = useServerFn(listExternalDashboardsFn);
  const saveFn = useServerFn(saveExternalDashboardFn);
  const leverage = useServerFn(fetchDellLeverageFn);
  const all = useQuery({ queryKey: externalDashboardsKey, queryFn: () => list() });
  const dell = useQuery({ queryKey: ["dell-leverage"], queryFn: () => leverage(), staleTime: 5 * 60_000 });
  const creating = !token && !id;
  const current: ExternalDashboardAdmin | undefined = all.data?.dashboards.find((d) => (token ? d.token === token : d.id === id));

  const [loaded, setLoaded] = useState(creating);
  const [title, setTitle] = useState(creating ? "New external dashboard" : "");
  const [audience, setAudience] = useState("");
  const [active, setActive] = useState(true);
  const [viewers, setViewers] = useState<string[]>([]);
  const [companies, setCompanies] = useState<string[]>([]);
  const [newViewer, setNewViewer] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (loaded || !current) return;
    setTitle(current.title); setAudience(current.audience); setActive(current.active); setViewers(current.viewers); setCompanies(current.companies); setLoaded(true);
  }, [current, loaded]);

  const options = useMemo(() => selectableCompanies(dell.data?.rows ?? []), [dell.data]);
  const shown = options.filter((c) => c.toLowerCase().includes(search.trim().toLowerCase()));
  const selected = new Set(companies);
  // Saved companies that no longer have open workstreams stay listed so they can be removed.
  const orphaned = companies.filter((k) => !options.some((c) => portCoKey(c) === k));

  function addViewer() {
    const email = normalizeViewerEmail(newViewer);
    if (!email) return;
    if (!isViewerEmail(email)) { setError("Viewers need a dell.com address."); return; }
    setError("");
    if (!viewers.includes(email)) setViewers([...viewers, email].sort());
    setNewViewer("");
  }
  const toggle = (company: string, on: boolean) => { const k = portCoKey(company); setCompanies(on ? [...new Set([...companies, k])] : companies.filter((c) => c !== k)); };

  const save = useMutation({
    mutationFn: () => saveFn({ data: { ...(current ? { id: current.id } : {}), title: title.trim(), audience: audience.trim(), active, companies, viewers } }),
    onSuccess: async (result) => {
      if (!result.ok) { setError(result.error); return; }
      await queryClient.invalidateQueries({ queryKey: externalDashboardsKey });
      toast.success("External dashboard saved");
      onSaved?.();
      onClose();
    },
    onError: () => setError("The dashboard couldn't be saved. Please try again."),
  });

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{creating ? "New external dashboard" : "Edit external dashboard"}</DialogTitle>
        <DialogDescription>Only the people listed here can open it, and they can change only OCTO status and OCTO notes.</DialogDescription>
      </DialogHeader>
      {!loaded ? <p className="text-sm text-muted-foreground">{all.isError || all.data?.error ? "This dashboard couldn't be loaded." : "Loading…"}</p> : <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="ext-title">Page title</Label><Input id="ext-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="ext-audience">Audience</Label><Input id="ext-audience" value={audience} maxLength={120} placeholder="Who it's for" onChange={(e) => setAudience(e.target.value)} /></div>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
          <div><Label htmlFor="ext-active">Available to viewers</Label><p className="text-xs text-muted-foreground">Turn off to close it to everyone outside the team.</p></div>
          <Switch id="ext-active" checked={active} onCheckedChange={setActive} />
        </div>
        {current && <div className="flex items-center gap-2">
          <Input readOnly aria-label="Private link" value={externalLink(current.token)} className="font-mono text-xs" />
          <Button type="button" variant="outline" size="sm" onClick={() => void copyExternalLink(current.token)}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy</Button>
        </div>}
        <div className="space-y-2">
          <Label htmlFor="ext-viewer">Viewers (dell.com addresses)</Label>
          <div className="flex gap-2">
            <Input id="ext-viewer" type="email" value={newViewer} placeholder="name@dell.com" onChange={(e) => setNewViewer(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addViewer(); } }} />
            <Button type="button" variant="outline" onClick={addViewer}>Add</Button>
          </div>
          {viewers.length ? <ul className="flex flex-wrap gap-1.5">{viewers.map((v) => <li key={v} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs">
            {v}<button type="button" aria-label={`Remove ${v}`} className="text-muted-foreground hover:text-foreground" onClick={() => setViewers(viewers.filter((x) => x !== v))}><X className="h-3 w-3" /></button>
          </li>)}</ul> : <p className="text-xs text-muted-foreground">No viewers yet. Nobody outside the team can open this dashboard.</p>}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="ext-search">Companies shown ({companies.length})</Label>
            <div className="flex gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => setCompanies([...new Set([...companies, ...shown.map(portCoKey)])])}>Select all</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setCompanies([])}>Clear</Button>
            </div>
          </div>
          <Input id="ext-search" value={search} placeholder="Search companies with Dell workstreams" onChange={(e) => setSearch(e.target.value)} />
          <div className="max-h-56 overflow-y-auto rounded-md border border-border p-2">
            {dell.isPending ? <p className="p-2 text-xs text-muted-foreground">Loading companies…</p>
              : !shown.length && !orphaned.length ? <p className="p-2 text-xs text-muted-foreground">{options.length ? "No companies match." : "Companies couldn't be loaded."}</p>
              : <ul className="grid gap-1 sm:grid-cols-2">
                {shown.map((c) => <li key={c}><label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted">
                  <Checkbox checked={selected.has(portCoKey(c))} onCheckedChange={(v) => toggle(c, v === true)} aria-label={c} /><span className="truncate">{c}</span></label></li>)}
                {!search && orphaned.map((k) => <li key={k}><label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm text-muted-foreground hover:bg-muted">
                  <Checkbox checked onCheckedChange={() => setCompanies(companies.filter((c) => c !== k))} aria-label={k} /><span className="truncate">{k} (no open workstreams)</span></label></li>)}
              </ul>}
          </div>
        </div>
        {!!current?.edits.length && <div className="space-y-1.5">
          <p className="text-sm font-medium">Recent viewer edits</p>
          <ul className="space-y-1 text-xs text-muted-foreground">{current.edits.map((e, i) => <li key={i}>
            {e.at.slice(0, 10)} · {e.email} · {e.company} · {fieldLabel(e.field)}: {e.after || "cleared"}
          </li>)}</ul>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button disabled={!loaded || !title.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
