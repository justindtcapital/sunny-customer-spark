// Dell Leverage Dashboard: a QBR view of the Sell-In and Sell-With workstreams, written from Dell's
// side. Rows come from fetchDellLeverageFn, which only returns Dell-facing fields (no DTC
// priorities, ROI ratings, owners or internal notes), so the page is safe to share on screen.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, ChevronUp, ExternalLink, Loader2, Pencil, Sparkles, X } from "lucide-react";
import { PortcoLogo } from "@/components/portfolio/PortcoLogo";
import { DellQuarterSummary } from "./DellQuarterSummary";
import { DellInvestmentSummary } from "./DellInvestmentSummary";
import { draftDellNotesFn, fetchDellLeverageFn, type DellLeverageData } from "@/utils/dell-leverage.functions";
import { updateWorkstreamFn } from "@/utils/asana.functions";
import { useAuth } from "@/lib/auth-context";
import {
  DEFAULT_DELL_FILTER, DELL_CLOSED, DELL_MOTIONS, DELL_ASKS_FIELD, DELL_NOTES_FIELD, NO_BU, PIPELINE_STAGES, closedCounts, companyStageBoard, engagementList, formatAsks, noteBullets, parseAsks,
  filterDellRows, peopleOf, shortPersonName, stageCounts, summarizeDell, trackIndex,
  type DellFilter, type DellMotion, type DellRow, type DellStage, type DellWorkstream, type StakeholderPerson,
} from "@/lib/dell-leverage";
import { useWorkstreams } from "@/lib/use-workstreams";
import { WorkstreamDetail, statusTone } from "@/components/portfolio/WorkstreamsPanel";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MultiSelect } from "@/components/ui/multi-select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";

export const MOTION_COLOR: Record<DellMotion, string> = { "Sell-In": "var(--motion-sell-in)", "Sell-With": "var(--motion-sell-with)" };
/** One colour per status, so progress reads left to right: gray → sky blue → amber → green → Dell blue. */
export const STAGE_COLOR: Record<DellStage, string> = {
  Interested: "var(--stage-interested)",
  "Working to Engage": "var(--stage-working)",
  "Engaged / Stalled": "var(--stage-stalled)",
  "Engaged / Progressing": "var(--stage-progressing)",
  Existing: "var(--stage-existing)",
  "Not Moving Forward": "var(--muted-foreground)",
  "Not set": "var(--muted-foreground)",
};
const ALL = "__all";
const TRACK_LABELS = ["Interested", "Working", "Stalled", "Progressing", "Existing"];

export function useDellLeverage() {
  const { email, ready } = useAuth();
  return useQuery<DellLeverageData>({ queryKey: ["dell-leverage"], queryFn: () => fetchDellLeverageFn(), enabled: ready && !!email, staleTime: 5 * 60_000 });
}

function Section({ title, sub, children, className = "", right }: { title: string; sub?: string; children: React.ReactNode; className?: string; right?: React.ReactNode }) {
  const [expanded, setExpanded] = useState(true);
  return <Card className={cn("border-border", className)}><CardContent className="p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-display text-base font-semibold text-foreground">{title}</h2>
        {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {right}
        <Button variant="ghost" size="sm" className="h-8 gap-1.5 text-xs"
          aria-expanded={expanded} aria-controls="dell-workstreams-content"
          onClick={() => setExpanded((open) => !open)}>
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          {expanded ? "Hide" : "Show"}
        </Button>
      </div>
    </div>
    <div id="dell-workstreams-content" hidden={!expanded} className="mt-4">{children}</div>
  </CardContent></Card>;
}

/** Stage bars in each status's colour. Earliest stage on top. Also used on the hub tile. */
export function DellFunnel({ rows, selected, onStage, compact = false }: { rows: DellRow[]; selected?: DellStage | null; onStage?: (s: DellStage) => void; compact?: boolean }) {
  const counts = stageCounts(rows).filter((c) => (PIPELINE_STAGES as DellStage[]).includes(c.stage));
  const max = Math.max(1, ...counts.map((c) => c.total));
  return <div className={cn("w-full", compact ? "space-y-1.5" : "space-y-2")}>
    {counts.map((c) => (
      <button key={c.stage} type="button" disabled={!onStage} onClick={() => onStage?.(c.stage)}
        className={cn("grid w-full items-center gap-3 rounded-md px-1.5 py-1 text-left", compact ? "grid-cols-[8.5rem_1fr_2rem]" : "grid-cols-[11rem_1fr_2.5rem]", onStage && "hover:bg-muted/50", selected === c.stage && "bg-muted")}>
        <span className={cn("truncate text-foreground", compact ? "text-[11px]" : "text-xs")}>{c.stage}</span>
        <span className={cn("flex overflow-hidden rounded-sm bg-muted/60", compact ? "h-3" : "h-5")}>
          {c.total > 0 && <span title={`Sell-In: ${c["Sell-In"]} · Sell-With: ${c["Sell-With"]}`} style={{ width: `${(c.total / max) * 100}%`, background: STAGE_COLOR[c.stage] }} />}
        </span>
        <span className={cn("text-right tabular-nums text-foreground", compact ? "text-[11px]" : "text-sm font-medium")}>{c.total}</span>
      </button>
    ))}
  </div>;
}

/** Ring colour for a company circle: one motion's colour, or split when it holds both. */
const motionRing = (motions: DellMotion[]) => motions.length > 1
  ? `linear-gradient(90deg, ${MOTION_COLOR["Sell-In"]} 50%, ${MOTION_COLOR["Sell-With"]} 50%)`
  : MOTION_COLOR[motions[0] ?? "Sell-In"];

/** Round company logo with its motion ring (split ring = both motions). */
function RingLogo({ company, website, motions, size = "md", count }: { company: string; website?: string; motions: DellMotion[]; size?: "sm" | "md" | "lg"; count?: number }) {
  return <span className="relative inline-flex shrink-0 rounded-full p-[2px]" style={{ background: motionRing(motions) }}>
    <span className="block rounded-full bg-card p-px"><PortcoLogo name={company} website={website} size={size} fill /></span>
    {!!count && count > 1 && <span className="absolute -right-1.5 -top-1 rounded-full bg-foreground px-1 text-[9px] font-semibold leading-4 text-background">{count}</span>}
  </span>;
}

const STAGE_SUB: Partial<Record<DellStage, string>> = { Existing: "Live with Dell" };

/** The page's main navigation: one full-width column per status, each a same-height tile over its company logos. */
function CompanyBoard({ rows, websites, stage, company, onStage, onCompany }: {
  rows: DellRow[]; websites: Record<string, string>; stage: DellStage | null; company: string | null;
  onStage: (s: DellStage) => void; onCompany: (c: string) => void;
}) {
  const board = companyStageBoard(rows);
  const summary = summarizeDell(rows);
  return <div className="grid min-w-[56rem] gap-3" style={{ gridTemplateColumns: `repeat(${board.length}, minmax(0, 1fr))` }}>
    {board.map((col) => {
      const on = stage === col.stage;
      const sub = col.stage === "Engaged / Stalled" && summary.stalledShare != null ? `${Math.round(summary.stalledShare * 100)}% of engaged` : STAGE_SUB[col.stage];
      return <div key={col.stage} className={cn("flex min-w-0 flex-col overflow-hidden rounded-lg border border-t-4 transition-opacity", on ? "border-primary bg-muted/40" : "border-border", stage && !on && "opacity-50")}
        style={{ borderTopColor: STAGE_COLOR[col.stage] }}>
        <button type="button" onClick={() => onStage(col.stage)} aria-pressed={on} title={col.stage}
          className={cn("flex h-[5.25rem] flex-col justify-between border-b border-border px-3 py-2.5 text-left transition-colors hover:bg-muted/60", on && "bg-muted")}>
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] uppercase leading-tight tracking-wide text-muted-foreground">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: STAGE_COLOR[col.stage] }} /><span className="truncate">{col.stage}</span>
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="font-display text-2xl font-semibold leading-none tabular-nums" style={{ color: STAGE_COLOR[col.stage] }}>{col.companies.length}</span>
            <span className="truncate text-[11px] text-muted-foreground">{col.companies.length === 1 ? "company" : "companies"} · {col.workstreams} ws</span>
          </span>
          <span className="block truncate text-[11px] leading-tight text-muted-foreground">{sub ?? "\u00a0"}</span>
        </button>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] content-start gap-x-1 gap-y-2 p-2">
          {col.companies.map((c) => (
            <button key={c.company} type="button" onClick={() => onCompany(c.company)}
              title={`${c.company} · ${c.motions.join(" + ")} · ${c.workstreams} workstream${c.workstreams === 1 ? "" : "s"}`}
              className={cn("flex min-w-0 flex-col items-center gap-1 rounded-md p-1 hover:bg-muted/60", company === c.company && "bg-muted ring-1 ring-primary", company && company !== c.company && "opacity-40")}>
              <RingLogo company={c.company} website={websites[c.company]} motions={c.motions} count={c.workstreams} />
              <span className="w-full truncate text-center text-[10px] leading-tight text-foreground">{c.company}</span>
            </button>
          ))}
          {!col.companies.length && <p className="col-span-full px-1 py-2 text-[11px] text-muted-foreground">None yet</p>}
        </div>
      </div>;
    })}
  </div>;
}

// ─── Engagement notes (V.I.C. drafts, saved only when approved) ─────

type Drafts = {
  get: (gid: string) => string | undefined; asks: (gid: string) => string[] | undefined;
  loading: (gid: string) => boolean; redraft: (gid: string) => void; error: string;
  clear: (gid: string) => void;
};

/**
 * V.I.C. drafts only for the workstream explicitly selected inline; never on page load.
 */
function useNoteDrafts(): Drafts {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [asks, setAsks] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const run = useCallback((ids: string[]) => {
    setBusy((b) => { const n = new Set(b); ids.forEach((i) => n.add(i)); return n; });
    return draftDellNotesFn({ data: { gids: ids } })
      .then((r) => {
        setDrafts((d) => ({ ...d, ...r.drafts })); setAsks((d) => ({ ...d, ...r.asks }));
        setError(r.error || ""); return r;
      })
      .catch(() => { setError("V.I.C. couldn't draft notes right now."); return null; })
      .finally(() => setBusy((b) => { const n = new Set(b); ids.forEach((i) => n.delete(i)); return n; }));
  }, []);
  return {
    get: (gid) => drafts[gid],
    asks: (gid) => asks[gid],
    loading: (gid) => busy.has(gid),
    error,
    clear: (gid) => {
      setDrafts((d) => { const next = { ...d }; delete next[gid]; return next; });
      setAsks((d) => { const next = { ...d }; delete next[gid]; return next; });
    },
    redraft: (gid) => { void run([gid]).then((r) => { if (r && !r.drafts[gid] && !r.asks[gid]) toast.error(r.error || "V.I.C. had nothing to suggest for this workstream."); }); },
  };
}

type BoxKind = "notes" | "asks";
const BOX: Record<BoxKind, { field: string; noun: string; empty: string; drafting: string; saved: string; cleared: string; placeholder: string; draftLabel: string }> = {
  notes: { field: DELL_NOTES_FIELD, noun: "Engagement notes", empty: "No engagement notes yet.", drafting: "V.I.C. is drafting notes…", saved: "Engagement notes saved", cleared: "Engagement notes cleared", placeholder: "Where it stands, then Next steps: …", draftLabel: "V.I.C. draft — not saved" },
  asks: { field: DELL_ASKS_FIELD, noun: "Asks", empty: "No asks yet.", drafting: "V.I.C. is suggesting asks…", saved: "Asks saved", cleared: "Asks cleared", placeholder: "One ask per line, e.g. Introduction to the ISG storage lead", draftLabel: "V.I.C. suggestions — not saved" },
};

/** Show every saved bullet in full. */
function AskList({ items }: { items: string[] }) {
  return <ul className="list-disc space-y-0.5 break-words pl-3.5 text-xs leading-snug text-foreground">
    {items.map((a, i) => <li key={`${i}:${a}`}>{a}</li>)}
  </ul>;
}

function NotePreview({ text }: { text: string }) {
  const { headline, items } = useMemo(() => noteBullets(text), [text]);
  return <AskList items={[headline, ...items].filter(Boolean)} />;
}

/** The selected workstream editor; drafts remain editable and save only on an explicit click. */
function DellTextBox({ ws, kind, drafts, onSaved }: { ws: DellWorkstream; kind: BoxKind; drafts: Drafts; onSaved: () => void }) {
  const cfg = BOX[kind];
  const stored = kind === "notes" ? ws.engagementNotes : formatAsks(ws.asks);
  const [saved, setSaved] = useState(stored);
  const suggested = kind === "notes" ? drafts.get(ws.workstreamId) : drafts.asks(ws.workstreamId);
  const draft = Array.isArray(suggested) ? formatAsks(suggested) : suggested;
  const loading = drafts.loading(ws.workstreamId);
  const [text, setText] = useState(kind === "asks" ? parseAsks(stored).join("\n") : stored);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [requestedDraft, setRequestedDraft] = useState(false);
  useEffect(() => setSaved(stored), [stored]);
  useEffect(() => { if (requestedDraft && draft) setText(kind === "asks" ? parseAsks(draft).join("\n") : draft); }, [draft, kind, requestedDraft]);
  const fromEdit = (v: string) => kind === "asks" ? formatAsks(v.split("\n")) : v.trim();

  const save = async (raw: string) => {
    const value = fromEdit(raw);
    setSaving(true);
    try {
      const r = await updateWorkstreamFn({ data: { gid: ws.workstreamId, changes: [{ gid: cfg.field, type: "text", original: saved, value }] } });
      if (!r.ok) { toast.error(r.error); return; }
      setSaved(value); setEditing(false); setRequestedDraft(false); toast.success(value ? cfg.saved : cfg.cleared); onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't save."); } finally { setSaving(false); }
  };
  const beginEdit = () => {
    setText(kind === "asks" ? parseAsks(saved).join("\n") : saved);
    setRequestedDraft(false);
    setEditing(true);
  };
  const beginDraft = () => {
    drafts.clear(ws.workstreamId);
    setRequestedDraft(true);
    drafts.redraft(ws.workstreamId);
  };
  return <div className="relative min-h-10 pb-5" data-dell-text-box={kind}>
    {editing ? <div className="space-y-1.5">
      <Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={4} className="text-xs text-foreground" placeholder={cfg.placeholder} aria-label={`${cfg.noun} for ${ws.name}`} disabled={saving} />
      {requestedDraft && draft && <p className="text-[10px] text-muted-foreground">{cfg.draftLabel}</p>}
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" className="h-6 px-2 text-[11px]" disabled={saving || loading || (!text.trim() && !saved)} onClick={() => void save(text)}>{saving && <Loader2 className="h-3 w-3 animate-spin" />}Save</Button>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground" disabled={saving || loading} onClick={() => { setEditing(false); setRequestedDraft(false); }}>Cancel</Button>
        <Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="h-6 w-6 p-0 text-muted-foreground/60 hover:text-foreground [&_svg]:size-3" aria-label={`Draft ${cfg.noun} for ${ws.name} with V.I.C.`} disabled={saving || loading} onClick={beginDraft}>
          {loading ? <Loader2 className="animate-spin" /> : <Sparkles />}
        </Button></TooltipTrigger><TooltipContent>Draft with V.I.C.</TooltipContent></Tooltip>
      </div>
    </div> : kind === "notes" ? (saved && <NotePreview text={saved} />) : (saved && <AskList items={parseAsks(saved)} />)}
    {!editing && <div className="absolute bottom-0 right-0 flex gap-0.5">
      <Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="h-4 w-4 p-0 text-muted-foreground/60 hover:text-foreground [&_svg]:size-2.5" aria-label={`Edit ${cfg.noun} for ${ws.name}`} disabled={saving || loading} onClick={beginEdit}><Pencil /></Button></TooltipTrigger><TooltipContent>Edit {cfg.noun}</TooltipContent></Tooltip>
    </div>}
  </div>;
}

function People({ people, empty = "No Dell stakeholders named yet." }: { people: StakeholderPerson[]; empty?: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!people.length) return <p className="text-[11px] text-hot-foreground">{empty}</p>;
  const visible = expanded ? people : people.slice(0, 3);
  const extra = people.length - visible.length;
  const restTitle = people.slice(3).map((p) => p.title ? `${p.name} — ${p.title}` : p.name).join("\n");
  return <span className="flex flex-wrap gap-1">{visible.map((p) => (
    <span key={`${p.linked}:${p.name}`} title={p.title ? `${p.name} — ${p.title}` : p.name}
      className={cn("rounded-full border px-2 py-0.5 text-[11px]", p.linked ? "border-border bg-muted text-foreground" : "border-dashed border-muted-foreground/50 text-muted-foreground")}>
      {shortPersonName(p.name)}
    </span>
  ))}{extra > 0 && (
    <button type="button" onClick={() => setExpanded(true)} title={restTitle}
      className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
      +{extra}
    </button>
  )}{expanded && people.length > 3 && (
    <button type="button" onClick={() => setExpanded(false)}
      className="rounded-full px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground">
      Less
    </button>
  )}</span>;
}

/** Gantt-style track: five steps from Interested to Existing, filled in the current status's colour up to where this motion stands. */
function StageTrack({ motion, stage, statuses }: { motion: DellMotion; stage: DellStage; statuses: string[] }) {
  const at = trackIndex(stage);
  return <div className="min-w-0">
    <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground" title={statuses.join(", ")}>
      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: MOTION_COLOR[motion] }} />{motion} · <span className="truncate text-foreground">{stage === "Not set" ? "Not set" : stage}</span>
    </p>
    <div className="mt-1 flex gap-0.5" aria-label={`${motion}: ${stage}`}>
      {PIPELINE_STAGES.map((s, i) => <span key={s} className={cn("h-2 flex-1 rounded-sm", at < 0 || i > at ? "bg-muted" : "")}
        style={at >= 0 && i <= at ? { background: STAGE_COLOR[stage], opacity: i === at ? 1 : 0.45 } : undefined} />)}
    </div>
  </div>;
}

/** The workstream list under the board: company on the left, then engagement, where it stands, Dell people and notes. */
function EngagementList({ rows, websites, drafts, company, onCompany, onOpen, onSaved }: {
  rows: DellRow[]; websites: Record<string, string>; drafts: Drafts; company: string | null;
  onCompany: (c: string) => void; onOpen: (gid: string) => void; onSaved: () => void;
}) {
  const allGroups = useMemo(() => engagementList(rows), [rows]);
  const [showDtc, setShowDtc] = useState(true);
  const [showOcto, setShowOcto] = useState(false);
  const [hiddenDtc, setHiddenDtc] = useState<string[]>([]);
  const dtcCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const g of allGroups) for (const w of g.workstreams) if (w.dtcStatus) m[w.dtcStatus] = (m[w.dtcStatus] ?? 0) + 1;
    return m;
  }, [allGroups]);
  const dtcOptions = Object.keys(dtcCounts).sort();
  // Deselected DTC statuses hide those workstreams; workstreams with no DTC status always stay.
  const groups = useMemo(() => !hiddenDtc.length ? allGroups : allGroups
    .map((g) => ({ ...g, workstreams: g.workstreams.filter((w) => !w.dtcStatus || !hiddenDtc.includes(w.dtcStatus)) }))
    .filter((g) => g.workstreams.length), [allGroups, hiddenDtc]);
  const toggleDtc = (st: string) => setHiddenDtc((h) => h.includes(st) ? h.filter((x) => x !== st) : [...h, st]);
  const dtcControl = <><label className="inline-flex cursor-pointer items-center gap-1 text-[9px] font-normal normal-case tracking-normal text-muted-foreground">
    <Checkbox className="h-3 w-3" checked={showDtc} onCheckedChange={(v) => setShowDtc(v === true)} aria-label="DTC status" />DTC status
  </label><Popover>
    <PopoverTrigger asChild>
      <Button type="button" variant="ghost" size="icon" aria-label="Filter DTC statuses" title="Filter DTC statuses" className="h-4 w-4 text-muted-foreground"><ChevronDown className="h-2.5 w-2.5" /></Button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-60 p-2 text-xs">
      <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 font-medium hover:bg-muted">
        <Checkbox checked={showDtc} onCheckedChange={(v) => setShowDtc(v === true)} /> DTC status pills
      </label>
      <div className="my-1 border-t" />
      <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-muted">
        <Checkbox checked={!hiddenDtc.length} onCheckedChange={() => setHiddenDtc(hiddenDtc.length ? [] : [...dtcOptions])} /> All statuses
      </label>
      {dtcOptions.map((st) => <label key={st} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-muted">
        <Checkbox checked={!hiddenDtc.includes(st)} onCheckedChange={() => toggleDtc(st)} />
        <span className="flex-1">{st}</span><span className="text-muted-foreground">{dtcCounts[st]}</span>
      </label>)}
    </PopoverContent>
  </Popover><label className="inline-flex cursor-pointer items-center gap-1 text-[9px] font-normal normal-case tracking-normal text-muted-foreground">
    <Checkbox className="h-3 w-3" checked={showOcto} onCheckedChange={(v) => setShowOcto(v === true)} aria-label="OCTO status" />OCTO status
  </label></>;
  if (!allGroups.length) return <p className="py-6 text-center text-xs text-muted-foreground">No workstreams match these filters.</p>;
  return <div className="overflow-x-auto">
    <table className="w-full min-w-[840px] table-fixed text-xs [&_th]:px-2.5 [&_td]:px-2.5 [&_th:first-child]:pl-0 [&_td:first-child]:pl-0 [&_th:last-child]:pr-0 [&_td:last-child]:pr-0">
      <colgroup><col className="w-[13%]" /><col className="w-[17%]" /><col className="w-[20%]" /><col className="w-[14%]" /><col className="w-[20%]" /><col className="w-[16%]" /></colgroup>
      <thead><tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
        <th className="py-2 font-medium">Company</th>
        <th className="py-2 font-medium">
          Engagement
          <span className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1">{dtcControl}</span>
        </th>
        <th className="py-2 font-medium">
          Where it stands
          <span className="mt-0.5 flex justify-between text-[9px] normal-case tracking-normal">{TRACK_LABELS.map((l) => <span key={l}>{l}</span>)}</span>
        </th>
        <th className="py-2 font-medium">Key Dell stakeholders</th>
        <th className="py-2 font-medium">Current state & next steps</th>
        <th className="py-2 font-medium">Asks of Dell</th>
      </tr></thead>
      <tbody>
        {!groups.length && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">No workstreams match these DTC statuses.</td></tr>}
        {groups.flatMap((g) => g.workstreams.map((w, i) => (
          <tr key={w.workstreamId} className={cn("align-top", i === 0 ? "border-t border-border" : "border-t border-dashed border-border/60")}>
            <td className="py-3">
              {i === 0 && <button type="button" onClick={() => onCompany(g.company)} className={cn("flex w-full min-w-0 items-center gap-2 rounded-md text-left hover:underline", company === g.company && "font-semibold")}>
                <RingLogo company={g.company} website={websites[g.company]} motions={DELL_MOTIONS.filter((m) => g.workstreams.some((x) => x.motions.some((y) => y.motion === m)))} size="sm" />
                <span className="min-w-0 break-words text-sm font-medium text-foreground">{g.company}</span>
              </button>}
            </td>
            <td className="py-3">
              <button type="button" onClick={() => onOpen(w.workstreamId)} className="group inline-flex max-w-full items-start gap-1 text-left text-sm font-medium text-foreground hover:underline">
                <span className="min-w-0 break-words">{w.name}</span><ExternalLink className="mt-1 h-3 w-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
              </button>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{w.bu}{w.products.length ? ` · ${w.products.map((p) => p.replace(/^Dell /, "")).join(", ")}` : ""}</p>
              {showDtc && w.dtcStatus && (
                <span className={cn("mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium leading-tight", statusTone(w.dtcStatus))}>
                  DTC: {w.dtcStatus}
                </span>
              )}
              {showOcto && !!w.octoStatuses?.length && <div className="mt-1 flex flex-wrap gap-1">
                {w.octoStatuses.map((status) => <span key={status} className="inline-flex rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-medium leading-tight text-foreground">OCTO: {status}</span>)}
              </div>}
            </td>
            <td className="space-y-2 py-3">{w.motions.map((m) => <StageTrack key={m.motion} motion={m.motion} stage={m.stage} statuses={m.statuses} />)}</td>
            <td className="py-3"><People people={peopleOf(rows.filter((r) => r.workstreamId === w.workstreamId))} empty="None named yet" /></td>
            <td className="py-3"><DellTextBox ws={w} kind="notes" drafts={drafts} onSaved={onSaved} /></td>
            <td className="py-3"><DellTextBox ws={w} kind="asks" drafts={drafts} onSaved={onSaved} /></td>
          </tr>
        )))}
      </tbody>
    </table>
  </div>;
}

export function DellLeverageDashboard() {
  const q = useDellLeverage();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<DellFilter>(DEFAULT_DELL_FILTER);
  const [openId, setOpenId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<DellFilter>) => setFilter((f) => ({ ...f, ...patch }));
  // A status or a company narrows the list; picking one replaces the other.
  const pickStage = (st: DellStage) => setFilter((f) => ({ ...f, company: null, stage: f.stage === st && !f.company ? null : st }));
  const pickCompany = (c: string) => setFilter((f) => ({ ...f, stage: null, company: f.company === c ? null : c }));
  const refresh = () => void qc.invalidateQueries({ queryKey: ["dell-leverage"] });

  const all = useMemo(() => q.data?.rows ?? [], [q.data]);
  // Which closed classifications to show: neither by default, one or both from the dropdown.
  const closed = useMemo(() => closedCounts(all), [all]);
  const closedShown = useMemo(() => DELL_CLOSED.filter((c) => (c === "Completed" ? filter.includeCompleted : filter.includeNoSuccess)), [filter]);
  const showClosed = (v: string[]) => set({ includeCompleted: v.includes("Completed"), includeNoSuccess: v.includes("No Success") });
  const rows = useMemo(() => filterDellRows(all, filter), [all, filter]);
  const boardRows = useMemo(() => filterDellRows(all, filter, ["stage", "company"]), [all, filter]);
  const motionRows = useMemo(() => filterDellRows(all, filter, ["motion", "stage", "company"]), [all, filter]);
  const closedFilteredRows = useMemo(() => filterDellRows(all, filter, ["motion", "stage", "company", "bu"]), [all, filter]);
  const listRows = rows;
  const listWorkstreams = useMemo(() => engagementList(listRows).flatMap((g) => g.workstreams), [listRows]);
  const drafts = useNoteDrafts();
  const buOptions = useMemo(() => [...new Set(all.map((r) => r.bu))].sort((a, b) => (a === NO_BU ? 1 : b === NO_BU ? -1 : a.localeCompare(b))), [all]);
  const filtered = JSON.stringify(filter) !== JSON.stringify(DEFAULT_DELL_FILTER);
  const listKey = `${filter.motion}|${filter.stage}|${filter.company}`;
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    if (filter.stage || filter.company) listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const motionButtons = !!all.length && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Motion">
    {DELL_MOTIONS.map((m) => {
      const n = new Set(motionRows.filter((r) => r.motion === m).map((r) => r.workstreamId)).size;
      const on = filter.motion === m;
      return <button key={m} type="button" aria-pressed={on} onClick={() => set({ motion: on ? "Both" : m })}
        className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
          on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted",
          filter.motion !== "Both" && !on && "opacity-50")}>
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: MOTION_COLOR[m] }} />{m}
        <span className="tabular-nums">{n}</span><span className={on ? "text-primary-foreground/80" : "text-muted-foreground"}>workstream{n === 1 ? "" : "s"}</span>
      </button>;
    })}
  </div>;

  const header = <div className="space-y-1">
    <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">Dell Leverage Dashboard</h1>
    <p className="text-sm text-muted-foreground">Where each Sell-In and Sell-With workstream stands with Dell.</p>
  </div>;

  if (!q.data && !q.isError) return <div className="space-y-4">{header}<p className="flex items-center gap-2 py-16 justify-center text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading Dell workstreams…</p></div>;
  if (!q.data || q.data.error) return <div className="space-y-4">{header}<Card className="border-border"><CardContent className="p-8 text-center text-sm text-muted-foreground">Dell workstream data is unavailable right now. Try again in a minute.</CardContent></Card></div>;
  if (!all.length) return <div className="space-y-4">{header}<Card className="border-border"><CardContent className="p-8 text-center text-sm text-muted-foreground">No workstreams have a Sell-In or Sell With Dell Status yet.</CardContent></Card></div>;

  const websites = q.data.websites ?? {};
  const chips = [
    filter.stage && { label: filter.stage, clear: () => set({ stage: null }) },
    filter.company && { label: filter.company, clear: () => set({ company: null }) },
  ].filter(Boolean) as Array<{ label: string; clear: () => void }>;

  return <div className="space-y-5">
    {header}

    {/* Company status board: the page's navigation, full width */}
    <Card className="border-border"><CardContent className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h2 className="font-display text-base font-semibold text-foreground">Companies by Dell status</h2>
          {motionButtons}
          <span className="text-xs text-muted-foreground">Split ring = both · number = workstreams at that status</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filtered && <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setFilter(DEFAULT_DELL_FILTER)}><X className="mr-1 h-3.5 w-3.5" />Clear filters</Button>}
          <MultiSelect
            options={[...DELL_CLOSED]}
            value={closedShown}
            onChange={showClosed}
            searchable={false}
            counts={closed}
            placeholder="Closed work hidden"
            formatLabel={(v) => `Show: ${v.join(" + ")}`}
            className="w-48"
          />
          <Select value={filter.bu ?? ALL} onValueChange={(v) => set({ bu: v === ALL ? null : v })}>
            <SelectTrigger className="h-8 w-48 text-xs" aria-label="Dell business unit"><SelectValue placeholder="Dell BU" /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All Dell BUs</SelectItem>{buOptions.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <div className="overflow-x-auto pb-1">
        <CompanyBoard rows={boardRows} websites={websites} stage={filter.company ? null : filter.stage} company={filter.company} onStage={pickStage} onCompany={pickCompany} />
      </div>
      {!q.data.stakeholdersLinked && <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><AlertTriangle className="h-3.5 w-3.5" />Network people couldn't be read, so stakeholder names aren't linked.</p>}
    </CardContent></Card>

    {/* Quarterly summary: Last quarter, Next quarter, and Dollar trending */}
    <DellQuarterSummary rows={all} financialCompanies={q.data.financialCompanies} motion={filter.motion} />

    {/* Relevant investment summary: 2026 Dell-engaged investments, next-quarter watch, and observations */}
    <DellInvestmentSummary rows={closedFilteredRows} allRows={all} facts={q.data.investmentFacts ?? []} motion={filter.motion} />

    {/* Workstream list, narrowed by anything clicked above */}
    <div ref={listRef} className="scroll-mt-4">
      <Section title={`Workstreams · ${listWorkstreams.length}`}
        right={<div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <button key={c.label} type="button" onClick={c.clear} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-primary bg-primary px-3 text-xs text-primary-foreground"><span className="max-w-[14rem] truncate">{c.label}</span><X className="h-3 w-3 shrink-0" /></button>
          ))}
        </div>}>
        {drafts.error && <p className="mb-2 text-xs text-muted-foreground">{drafts.error}</p>}
        <EngagementList rows={listRows} websites={websites} drafts={drafts} company={filter.company} onCompany={pickCompany} onOpen={setOpenId} onSaved={refresh} />
      </Section>
    </div>

    <WorkstreamEditorSheet gid={openId} onClose={() => setOpenId(null)} onSaved={refresh} />
  </div>;
}

/** The existing workstream editor in a side panel (loads the full workstream only when opened). */
function WorkstreamEditorSheet({ gid, onClose, onSaved }: { gid: string | null; onClose: () => void; onSaved: () => void }) {
  return <Sheet open={!!gid} onOpenChange={(o) => !o && onClose()}>
    <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
      {gid && <EditorBody gid={gid} onSaved={onSaved} />}
    </SheetContent>
  </Sheet>;
}

function EditorBody({ gid, onSaved }: { gid: string; onSaved: () => void }) {
  const { workstreams, loading } = useWorkstreams();
  const w = workstreams.find((x) => x.gid === gid);
  return <>
    <SheetHeader>
      <SheetTitle className="font-display">{w ? w.name || w.rawName : "Workstream"}</SheetTitle>
      <SheetDescription>{w ? `${w.company} · ${w.segment}` : ""}</SheetDescription>
    </SheetHeader>
    <p className="mt-3 flex items-start gap-1.5 rounded-md border border-warm-foreground/30 bg-warm px-2.5 py-2 text-[11px] text-warm-foreground">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />The editor shows internal fields such as priorities. Close it before sharing your screen.
    </p>
    <div className="mt-4">
      {w ? <WorkstreamDetail key={w.gid} w={w} onSaved={onSaved} />
        : loading ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading…</p>
        : <p className="text-xs text-muted-foreground">This workstream couldn't be loaded. Refresh and try again.</p>}
    </div>
  </>;
}
