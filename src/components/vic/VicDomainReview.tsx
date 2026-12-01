import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DOMAIN_CATEGORIES } from "@/lib/types";
import { PRIMARY_DOMAINS } from "@/lib/network-pyramid";
import { domainEditKey, domainEditSchema, type DomainProposal } from "@/lib/vic-domain-edits";
import { approveDomainEditsFn } from "@/utils/vic-domain-edits.functions";
import { Card, field } from "./VicReviewCards";

export function VicDomainReview({ p }: { p: { edits: DomainProposal[]; rejected: string[] } }) {
  const save = useServerFn(approveDomainEditsFn);
  const queries = useQueryClient();
  const [rows, setRows] = useState(p.edits);
  const [picked, setPicked] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [operationId] = useState(() => crypto.randomUUID());
  const approve = async () => {
    setBusy(true); setError("");
    try {
      const selected = rows.filter(r => picked.has(domainEditKey(r.edit)));
      const result = await save({ data: { operationId, approved: true, edits: selected.map(r => ({ edit: r.edit, expected: r.expected })) } });
      setNote(`${result.value.updated} updated · ${result.value.unchanged} already correct${result.value.warning ? ` · ${result.value.warning}` : ""}`);
      setDone(true);
      void queries.invalidateQueries();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save classifications."); }
    finally { setBusy(false); }
  };
  return <Card title={`Review: ${rows.length} domain classification${rows.length === 1 ? "" : "s"}`}>
    <div className="max-h-[480px] overflow-y-auto divide-y divide-border">
      {rows.map((r, i) => {
        const key = domainEditKey(r.edit);
        const options = r.edit.entity === "contact" ? PRIMARY_DOMAINS : DOMAIN_CATEGORIES;
        return <div key={key} className="flex items-start gap-2 py-2">
          <Checkbox aria-label={`Approve classification for ${r.name}`} disabled={busy || done} checked={picked.has(key)} onCheckedChange={checked => setPicked(prev => { const next = new Set(prev); if (checked === true) next.add(key); else next.delete(key); return next; })} />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-medium break-words">{r.name} <span className="text-xs text-muted-foreground">{r.edit.entity === "portco" ? "PortCo" : r.company}</span></div>
            <div className="text-xs text-muted-foreground">{r.expected || "Unassigned"} →</div>
            <select aria-label={`Domain for ${r.name}`} className={field} disabled={busy || done} value={r.edit.value} onChange={e => {
              const value = e.target.value;
              setRows(prev => prev.map((row, index) => index === i ? { ...row, edit: domainEditSchema.parse({ ...row.edit, value }) } : row));
            }}>{options.map(o => <option key={o} value={o}>{o}</option>)}</select>
            <p className="text-xs break-words text-muted-foreground">{r.reason}</p>
            {r.confidence === "needs_review" && <p className="text-xs font-medium text-warning">Uncertain — needs your judgment</p>}
          </div>
        </div>;
      })}
    </div>
    {p.rejected.length > 0 && <p className="text-xs text-muted-foreground">{p.rejected.join(" ")}</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {done ? <p role="status" className="text-xs text-muted-foreground">{note}</p> : <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || picked.size === 0} onClick={() => void approve()}>{busy ? "Saving…" : `Approve & save ${picked.size}`}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setPicked(new Set()); setDone(true); setNote("Declined — no records changed."); }}>Decline</Button>
    </div>}
  </Card>;
}