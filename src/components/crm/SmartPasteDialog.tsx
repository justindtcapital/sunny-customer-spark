import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { importContactsBatch } from "@/utils/bulk-import.functions";
import { importTargets } from "@/utils/sheets.functions";
import { enrichContact } from "@/utils/apollo.functions";
import { PasteReviewPanel, usePasteReview } from "@/components/crm/PasteReview";
import type { PastedContact } from "@/lib/paste-parse";
import {
  IMPORT_DESTINATIONS,
  destinationLabel,
  formatImportCompleteMessage,
  isImportDestinationSelected,
  type ImportDestinationChoice,
} from "@/lib/import-destination";
import { toast } from "sonner";

interface SmartPasteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Emails of contacts that already exist — used to mark duplicates in review. */
  existingEmails?: string[];
  /** Called after a successful add so the caller can refresh its data. */
  onImported?: () => void | Promise<void>;
  /** Pre-filled rows (e.g. people from the Morning Brief); still reviewed before saving. */
  initialText?: string;
}

export function SmartPasteDialog({ open, onOpenChange, existingEmails = [], onImported, initialText }: SmartPasteDialogProps) {
  const [text, setText] = useState("");
  useEffect(() => { if (open && initialText) setText(initialText); }, [open, initialText]);
  const [selectedDestination, setSelectedDestination] = useState<ImportDestinationChoice>("");
  const [enrich, setEnrich] = useState(true);
  const [busy, setBusy] = useState(false);
  const existing = useMemo(() => new Set(existingEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)), [existingEmails]);
  const isDuplicate = useCallback((r: PastedContact) => !!r.email && existing.has(r.email.trim().toLowerCase()), [existing]);
  const review = usePasteReview(text, isDuplicate);
  const { parsed, toImport } = review;
  const destLabel = destinationLabel(selectedDestination);

  const reset = () => {
    setText("");
    setSelectedDestination("");
    setEnrich(true);
    setBusy(false);
    review.reset();
  };

  const submit = async () => {
    if (!toImport.length || !isImportDestinationSelected(selectedDestination)) return;
    const chosenDest = selectedDestination;
    setBusy(true);
    try {
      const prepared = [];
      for (const p of toImport) {
        let name=p.name.trim(), role=p.title.trim(), company=p.company.trim(), email=p.email.trim(), linkedin=p.linkedinUrl, phone="", location="", sector="";
        if (enrich) {
          const parts=name.split(/\s+/);
          const r=await enrichContact({ data:{ email:email || undefined,firstName:parts[0] || undefined,lastName:parts.slice(1).join(" ") || undefined,company:company || undefined,linkedinUrl:linkedin || undefined } }).catch(() => ({ found: false } as const));
          if (r.found) { name=name || r.name || "";role=role || r.title || "";company=company || r.company || "";email=email || r.email || "";linkedin=linkedin || r.linkedinUrl || "";phone=r.phone || "";location=[r.city,r.state].filter(Boolean).join(", ");sector=r.industry || ""; }
        }
        prepared.push({ name,email,role,company,linkedin,phone,location,sector,prime:"",source:"Manual Entry" });
      }
      const result = chosenDest === "prospecting"
        ? await importTargets({
            data: {
              targets: prepared.map((p) => {
                const parts = (p.name || p.email).trim().split(/\s+/).filter(Boolean);
                return {
                  firstName: parts[0] || p.email || p.linkedin,
                  lastName: parts.slice(1).join(" "),
                  company: p.company,
                  role: p.role,
                  linkedin: p.linkedin,
                  email: p.email,
                  phone: p.phone,
                  location: p.location,
                  sector: p.sector,
                  stage: "Prospecting",
                  source: "Manual Entry",
                  researchPurpose: "",
                  reasonSurfaced: "",
                };
              }),
            },
          })
        : await importContactsBatch({ data: { contacts: prepared } });
      const message = formatImportCompleteMessage(chosenDest, {
        added: result.added,
        duplicates: result.duplicates,
        review: result.review,
      });
      if (result.review) toast.warning(message); else toast.success(message);
      if (result.added) await onImported?.();
      reset();onOpenChange(false);
    } catch(e) { toast.error(e instanceof Error ? e.message : "Import failed; review Admin before retrying."); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] grid-rows-[auto_1fr_auto]">
        <DialogHeader>
          <DialogTitle>{destLabel ? `Paste contacts to ${destLabel}` : "Paste contacts"}</DialogTitle>
          <DialogDescription className="text-xs">
            Paste anything — one per line: names, emails, LinkedIn URLs, "Name, Company", or rows
            copied straight from a spreadsheet. Choose Network or Prospecting and check the review table before adding.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 min-h-0 overflow-y-auto -mx-6 px-6">
          <div>
            <Label className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground mb-1.5 block">
              Destination *
            </Label>
            <div role="radiogroup" aria-label="Import destination" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {IMPORT_DESTINATIONS.map((opt) => {
                const active = selectedDestination === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-label={opt.label}
                    aria-checked={active}
                    onClick={() => setSelectedDestination(opt.value)}
                    className={`rounded-md border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-primary bg-primary/10 text-foreground"
                        : !selectedDestination
                          ? "border-destructive/50 bg-background text-foreground hover:bg-muted/50"
                          : "border-border bg-background text-foreground hover:bg-muted/50"
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{opt.description}</div>
                  </button>
                );
              })}
            </div>
            {!selectedDestination && (
              <p className="text-[10px] text-destructive mt-1">Required: choose Network or Prospecting before importing.</p>
            )}
          </div>

          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Jane Doe, Acme Corp, jane@acme.com\nhttps://linkedin.com/in/johnsmith\nerica.antos@mrcy.com\nGrace\tHopper\tCISO\tNavyTech`}
            className="h-32 text-xs font-mono"
          />

          <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer">
            <Checkbox checked={enrich} onCheckedChange={(v) => setEnrich(v === true)} className="mt-0.5" />
            <span>
              Enrich with Apollo on add.
              <span className="text-muted-foreground/70"> Recommended — fills blank titles and companies; never overwrites what you typed.</span>
            </span>
          </label>

          {(parsed.unparseable > 0 || parsed.headerSkipped > 0) && (
            <div className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-[11px] text-foreground">
              {parsed.unparseable > 0 && <span>{parsed.unparseable} line{parsed.unparseable !== 1 ? "s" : ""} couldn't be read (no name, email, or LinkedIn found) — skipped. </span>}
              {parsed.headerSkipped > 0 && <span>{parsed.headerSkipped} header row{parsed.headerSkipped !== 1 ? "s" : ""} ignored.</span>}
            </div>
          )}

          {toImport.length > 0 && (
            <div className="flex items-center gap-2 text-[11px]">
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  destLabel
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-destructive/50 bg-destructive/10 text-destructive"
                }`}
              >
                {destLabel ? `Destination: ${destLabel}` : "Destination required"}
              </span>
            </div>
          )}

          <PasteReviewPanel review={review} />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={toImport.length === 0 || busy || !selectedDestination}
            onClick={submit}
            title={!selectedDestination ? "Choose Network or Prospecting" : undefined}
          >
            {busy
              ? (enrich ? "Enriching & adding…" : "Adding…")
              : destLabel
                ? `Import ${toImport.length || ""} contact${toImport.length === 1 ? "" : "s"} to ${destLabel}`
                : "Choose destination to import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
