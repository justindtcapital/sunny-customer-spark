import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ExternalLink, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { workstreamTrailFn } from "@/utils/actions.functions";
import { canonicalOwnerName } from "@/lib/user-ownership";

/** Tagged people on an entry, one pill each (the stored value can list several). */
const people = (text: string | undefined) => [...new Set((text || "").split(/[,;\n]+/).map((n) => n.trim()).filter(Boolean))];

/** Read-only "Recent activity" list under a workstream's follow-ups in My Actions. */
export function WorkstreamTrail({ gid, company, segment }: { gid: string; company: string; segment: string }) {
  const load = useServerFn(workstreamTrailFn);
  const { data = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["my-actions", "trail", gid],
    queryFn: () => load({ data: { gid, company, segment } }),
    staleTime: 60_000,
  });
  const [open, setOpen] = useState("");
  return (
    <div className="@container space-y-1 border-t border-border pt-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <History className="h-3.5 w-3.5" />Recent activity{data.length ? ` · ${data.length}` : ""}
      </div>
      {isLoading && <p className="px-2 py-1 text-xs text-muted-foreground">Loading activity…</p>}
      {isError && <p role="alert" className="px-2 py-1 text-xs text-destructive">Couldn't load activity. <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => void refetch()}>Retry</Button></p>}
      {!isLoading && !isError && !data.length && <p className="px-2 py-1 text-xs text-muted-foreground">No emails, logged actions or notes recorded yet.</p>}
      <div className="max-h-64 overflow-y-auto">
      {/* Faint line running down behind the type badges, so the entries read as one timeline. */}
      <div className="relative space-y-1 text-[11px] before:absolute before:top-3 before:bottom-3 before:left-5 before:w-px before:bg-border">
      {data.map((a) => (
        <div key={a.id} className="relative">
        <div role="button" tabIndex={0} aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? "" : a.id)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(open === a.id ? "" : a.id); } }}
          className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 hover:bg-muted/40">
          <Badge variant="outline" className="shrink-0 bg-background px-1 text-[11px]">{a.label}</Badge>
          <span className="min-w-0 truncate" title={a.title}>{a.title}</span>
          {people(a.person).map((n) => (
            <span key={n} title={n} className="max-w-40 shrink-0 truncate rounded-full border border-border bg-secondary/50 px-1.5">{n}</span>
          ))}
          <span className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-muted-foreground">
            {a.owner && <span className="hidden @md:inline">{canonicalOwnerName(a.owner)}</span>}
            {a.url && <a href={a.url} target="_blank" rel="noreferrer" aria-label={a.drive ? "Open note in Google Drive" : "Open source"} title={a.drive ? "Open note in Google Drive" : "Open source"} onClick={(e) => e.stopPropagation()} className="text-primary"><ExternalLink className="h-3 w-3" /></a>}
            <span className="w-9 text-right tabular-nums">{a.date ? `${Number(a.date.slice(5, 7))}/${Number(a.date.slice(8, 10))}${a.date.slice(0, 4) !== String(new Date().getFullYear()) ? `/${a.date.slice(2, 4)}` : ""}` : "—"}</span>
          </span>
        </div>
        {open === a.id && (
          <div className="mb-1 ml-10 mr-2 space-y-1 rounded-md border border-border bg-background p-2">
            <div className="font-medium">{a.title}</div>
            <div className="whitespace-pre-wrap text-muted-foreground">{a.summary && a.summary !== a.title ? a.summary : "No further detail was recorded for this entry."}</div>
            {a.url && <a href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{a.drive ? "Open note in Google Drive" : "Open source"}<ExternalLink className="h-3 w-3" /></a>}
          </div>
        )}
        </div>
      ))}
      </div>
      </div>
    </div>
  );
}
