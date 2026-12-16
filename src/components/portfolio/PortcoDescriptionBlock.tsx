import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import type { PortfolioCompany } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { savePortcoDescriptionsFn } from "@/utils/portco-store.functions";

/** Short tagline + long description at the top of a PortCo; the pencil here is their only editor. */
export function PortcoDescriptionBlock({ company, canEdit, onSaved }: {
  company: PortfolioCompany; canEdit: boolean; onSaved?: (c: PortfolioCompany) => void;
}) {
  const save = useServerFn(savePortcoDescriptionsFn);
  const qc = useQueryClient();
  const shown = { tagline: company.tagline || "", description: company.description || "" };
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tagline, setTagline] = useState(shown.tagline);
  const [description, setDescription] = useState(shown.description);
  useEffect(() => { setEditing(false); setTagline(company.tagline || ""); setDescription(company.description || ""); }, [company.id, company.tagline, company.description]);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await save({ data: { ...(company.urid ? { urid: company.urid } : {}), name: company.name, tagline, description, expected: shown } });
      if (!res.ok) { toast.error(res.error); return; }
      if (res.syncError) toast.warning(res.syncError);
      onSaved?.({ ...company, tagline: res.tagline, description: res.description });
      void qc.invalidateQueries({ queryKey: ["portco-list"] });
      setEditing(false);
      toast.success("Description saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally { setBusy(false); }
  };

  if (editing) return (
    <section className="space-y-2 border-b border-border pb-4" data-testid="portco-descriptions">
      <Input aria-label="Short tagline" className="h-8 text-sm" maxLength={300} value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="Short tagline (one line)" />
      <Textarea aria-label="Long description" className="min-h-[120px] text-sm" maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Longer description" />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy} onClick={() => { setEditing(false); setTagline(shown.tagline); setDescription(shown.description); }}>Cancel</Button>
        <Button size="sm" className="h-7 text-xs" disabled={busy} onClick={() => void submit()}>{busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Save</Button>
      </div>
    </section>
  );
  return (
    <section className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 border-b border-border pb-4" data-testid="portco-descriptions">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium text-foreground">{shown.tagline || <span className="font-normal italic text-muted-foreground">No tagline yet</span>}</p>
        <p className="whitespace-pre-line text-sm text-muted-foreground">{shown.description || <span className="italic">No description yet</span>}</p>
      </div>
      {canEdit && (
        <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0 text-muted-foreground" aria-label="Edit tagline and description" title="Edit tagline and description" onClick={() => setEditing(true)}>
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      )}
    </section>
  );
}
