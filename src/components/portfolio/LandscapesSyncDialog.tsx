import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Copy, Globe, Loader2, RefreshCw, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { LANDSCAPES_PHASE2_PROMPT } from "@/lib/landscapes-payload";
import {
  previewLandscapesSyncFn,
  pushLandscapesSyncFn,
  type LandscapesPreviewResponse,
} from "@/utils/landscapes-sync.functions";

interface LandscapesSyncDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LandscapesSyncDialog({ open, onOpenChange }: LandscapesSyncDialogProps) {
  const loadPreview = useServerFn(previewLandscapesSyncFn);
  const pushSync = useServerFn(pushLandscapesSyncFn);
  const [data, setData] = useState<LandscapesPreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "exited">("all");
  const [copiedKey, setCopiedKey] = useState<"url" | "prompt" | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await loadPreview();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Landscapes preview");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) void refresh();
  }, [open]);

  const filtered = useMemo(() => {
    const rows = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter === "active" && !row.is_active) return false;
      if (statusFilter === "exited" && row.is_active) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.domain.toLowerCase().includes(q) ||
        (row.summary ?? "").toLowerCase().includes(q)
      );
    });
  }, [data, search, statusFilter]);

  async function handleSyncNow() {
    setPushing(true);
    try {
      const res = await pushSync();
      if (res.ok) {
        toast.success(res.remoteSummary ?? `Synced ${res.activeCount} active companies to DTC Landscapes`);
      } else {
        toast.error(res.error ?? "Landscapes sync failed");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Landscapes sync failed");
    } finally {
      setPushing(false);
    }
  }

  async function copyText(key: "url" | "prompt", text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`Copied ${label}`);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  const readyToPush = Boolean(data?.config.secretConfigured && data?.config.webhookConfigured);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] flex flex-col gap-4 overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Globe className="h-4 w-4 text-primary" />
            DTC Landscapes Sync
          </DialogTitle>
          <DialogDescription>
            Sanitized public portfolio feed for DTC Landscapes. Excludes internal ratings, ownership, notes, workstreams, and contacts.
          </DialogDescription>
        </DialogHeader>

        {loading && !data ? (
          <div className="flex items-center justify-center py-12 text-sm text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Building sanitized portfolio feed…
          </div>
        ) : error ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        ) : data ? (
          <div className="flex flex-col gap-3 min-h-0 flex-1 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span><strong className="text-foreground">{data.activeCount}</strong> active</span>
                <span><strong className="text-foreground">{data.exitedCount}</strong> exited (hidden)</span>
                <span><strong className="text-foreground">{data.approvedSummaryCount}</strong> approved taglines</span>
                <Badge variant={readyToPush ? "default" : "secondary"} className="text-[11px]">
                  {readyToPush ? "Webhook connected" : "Waiting for Landscapes receiver"}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={refresh} disabled={loading || pushing}>
                  <RefreshCw className={`h-3 w-3 mr-1 ${loading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
                <Button size="sm" className="h-7 text-xs" onClick={handleSyncNow} disabled={pushing || !readyToPush}>
                  {pushing && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                  Sync to Landscapes
                </Button>
              </div>
            </div>

            {data.portcoListWarning && (
              <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
                {data.portcoListWarning}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-44">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter companies, domains, or taglines…" className="h-8 pl-8 text-xs" />
              </div>
              <div className="flex items-center gap-1">
                {(["all", "active", "exited"] as const).map((tab) => (
                  <Button key={tab} size="sm" variant={statusFilter === tab ? "secondary" : "ghost"} className="h-8 text-xs capitalize" onClick={() => setStatusFilter(tab)}>
                    {tab}
                  </Button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted/90 backdrop-blur border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Company</th>
                    <th className="px-3 py-2 font-medium">Domain</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Public Tagline</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((row) => (
                    <tr key={row.crm_urid} className="hover:bg-muted/30">
                      <td className="px-3 py-2 align-top font-medium text-foreground whitespace-nowrap">
                        <div>{row.name}</div>
                        <div className="text-[11px] font-normal text-muted-foreground">{row.slug}</div>
                      </td>
                      <td className="px-3 py-2 align-top whitespace-nowrap text-muted-foreground">{row.domain}</td>
                      <td className="px-3 py-2 align-top whitespace-nowrap">
                        <Badge variant={row.is_active ? "outline" : "secondary"} className="text-[10px]">
                          {row.is_active ? "Active" : "Exited"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 align-top text-muted-foreground max-w-md">
                        {row.summary ?? <span className="italic">No tagline yet</span>}
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">
                        No companies match that filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <details className="rounded-md border border-border bg-muted/20 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-foreground">
                Connect DTC Landscapes (Phase 2 setup)
              </summary>
              <div className="mt-2 space-y-2 text-muted-foreground">
                <p>
                  Set the same <code className="text-foreground">LANDSCAPES_SYNC_SECRET</code> in both projects, then add <code className="text-foreground">LANDSCAPES_WEBHOOK_URL</code> here once the receiver is live in DTC Landscapes.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-background border border-border px-2 py-1 text-[11px] text-foreground break-all">
                    {data.config.feedUrl}
                  </code>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => copyText("url", data.config.feedUrl, "feed URL")}>
                    {copiedKey === "url" ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
                    Copy URL
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => copyText("prompt", LANDSCAPES_PHASE2_PROMPT, "Landscapes build prompt")}>
                    {copiedKey === "prompt" ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
                    Copy Landscapes Phase 2 prompt
                  </Button>
                </div>
              </div>
            </details>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}