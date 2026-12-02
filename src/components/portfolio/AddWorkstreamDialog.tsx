import { useRef, useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createWorkstreamFn } from "@/utils/asana.functions";
import { addWorkstreamToCache } from "@/lib/use-workstreams";
import { useAuth } from "@/lib/auth-context";
import { teamMemberFor } from "@/lib/user-ownership";
import { OWNER_OPTIONS, fieldMeta } from "@/lib/portco-fields-schema";
import { SWD_STATUS_FIELD } from "@/lib/sell-with-dell-status";
import { SELL_IN_FIELD } from "@/lib/sell-in-status";
import type { Workstream } from "@/lib/workstream-parse";
import {
  createWorkstreamFieldDefs,
  validateWorkstreamCreateDraft,
  type WorkstreamCreateSegment,
} from "@/lib/workstream-create";
import { WorkstreamFieldEditor } from "./WorkstreamFieldEditor";
import { StakeholderPicker, type Stakeholder } from "./StakeholderPicker";

const UNASSIGNED = "__unassigned__";

export function AddWorkstreamDialog({
  company,
  open,
  onOpenChange,
  onCreated,
}: {
  company: { name: string; urid?: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (workstream: Workstream) => void;
}) {
  const { email } = useAuth();
  const defaultOwner = (() => {
    const name = email ? teamMemberFor(email)?.displayName || "" : "";
    return OWNER_OPTIONS.includes(name) ? name : "";
  })();

  const create = useServerFn(createWorkstreamFn);
  const qc = useQueryClient();
  const nameRef = useRef<HTMLInputElement>(null);

  const [segment, setSegment] = useState<WorkstreamCreateSegment>("GTM");
  const [name, setName] = useState("");
  const [owner, setOwner] = useState(defaultOwner);
  const [fields, setFields] = useState<Record<string, string | string[]>>({});
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [notes, setNotes] = useState("");
  const [nameError, setNameError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  const fieldDefs = createWorkstreamFieldDefs(segment);

  const reset = () => {
    setSegment("GTM");
    setName("");
    setOwner(defaultOwner);
    setFields({});
    setStakeholders([]);
    setNotes("");
    setNameError("");
    setSaveError("");
    setSaving(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (saving) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNameError("");
    setSaveError("");

    const activeFields: Record<string, string | string[]> = {};
    for (const { fieldName } of fieldDefs) {
      const v = fields[fieldName];
      if (v !== undefined) activeFields[fieldName] = v;
    }
    const stakeholderNames = stakeholders.map((s) => s.name).filter(Boolean).join(", ");
    if (stakeholderNames) activeFields["Dell Stakeholders"] = stakeholderNames;

    const validated = validateWorkstreamCreateDraft({
      segment,
      name,
      owner,
      notes,
      fields: activeFields,
    });
    if (!validated.ok) {
      if (validated.field === "name") {
        setNameError(validated.error);
        nameRef.current?.focus();
      } else {
        setSaveError(validated.error);
      }
      return;
    }

    setSaving(true);
    let res: Awaited<ReturnType<typeof create>> | { ok: false; error: string } | undefined;
    try {
      res = await create({
        data: {
          company: company.name,
          ...(company.urid ? { urid: company.urid } : {}),
          segment,
          name: validated.name,
          owner: validated.owner,
          notes: validated.notes,
          fields: validated.fields,
        },
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err && typeof (err as { message?: unknown }).message === "string"
            ? (err as { message: string }).message
            : typeof err === "string" && err
              ? err
              : "Couldn't create workstream — please try again.";
      res = { ok: false, error: message };
    } finally {
      setSaving(false);
    }

    if (!res || !res.ok) {
      setSaveError(res?.error || "Couldn't create workstream — please try again.");
      return;
    }

    addWorkstreamToCache(res.workstream);
    if (SWD_STATUS_FIELD in validated.fields || SELL_IN_FIELD in validated.fields) {
      void qc.invalidateQueries({ queryKey: ["portco-table"] });
    }
    toast.success(`Added "${res.workstream.name}" to ${res.workstream.company}`);
    reset();
    onOpenChange(false);
    onCreated?.(res.workstream);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Workstream</DialogTitle>
          <DialogDescription className="text-xs">
            Create a new workstream for <span className="font-medium text-foreground">{company.name}</span>.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {saveError && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {saveError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">Track</Label>
              <div className="inline-flex w-full rounded-md border border-border p-0.5 text-xs">
                {(["GTM", "BD"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={segment === s}
                    onClick={() => setSegment(s)}
                    className={`flex-1 rounded px-2.5 py-1 font-medium transition-colors ${segment === s ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="new-ws-owner" className="text-[11px] text-muted-foreground">Owner</Label>
              <Select value={owner || UNASSIGNED} onValueChange={(v) => setOwner(v === UNASSIGNED ? "" : v)}>
                <SelectTrigger id="new-ws-owner" className="h-8 text-xs">
                  <SelectValue placeholder="Unassigned" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNASSIGNED} className="text-xs italic">Unassigned</SelectItem>
                  {OWNER_OPTIONS.map((o) => (
                    <SelectItem key={o} value={o} className="text-xs">{o}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="new-ws-name" className="text-[11px] text-muted-foreground">
              Workstream name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="new-ws-name"
              ref={nameRef}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError("");
              }}
              placeholder={segment === "BD" ? "e.g. Dell Services alignment" : "e.g. Pitch evolution"}
              maxLength={200}
              aria-invalid={!!nameError}
              className="h-8 text-xs"
            />
            {nameError && (
              <p role="alert" className="text-xs text-destructive">{nameError}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {fieldDefs.map(({ label, fieldName, def }) => (
              <div key={fieldName} className={def.type === "multi_enum" ? "space-y-1 sm:col-span-2" : "space-y-1"}>
                <p className="text-[11px] text-muted-foreground">{label}</p>
                <WorkstreamFieldEditor
                  meta={fieldMeta(def, "")}
                  value={fields[fieldName] ?? (def.type === "multi_enum" ? [] : "")}
                  onChange={(v) => setFields((prev) => ({ ...prev, [fieldName]: v }))}
                />
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">Stakeholders &amp; contacts</p>
            <StakeholderPicker value={stakeholders} onChange={setStakeholders} />
          </div>

          <div className="space-y-1">
            <Label htmlFor="new-ws-notes" className="text-[11px] text-muted-foreground">Detail</Label>
            <Textarea
              id="new-ws-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context, goals, or notes…"
              className="min-h-[68px] text-xs"
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => handleOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Add Workstream
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}