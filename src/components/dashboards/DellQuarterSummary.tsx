// Quarterly summary for the Dell Leverage Dashboard: three boxes above the workstream list —
// Last quarter (Positive / Concerns/asks), Next quarter (Things to watch / Concerns/asks),
// and Dollar trending (side-by-side Sell-In and Sell-With tables: 25, 26 YTD, trend arrow).
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Loader2, Pencil, Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  formatQuarter, nextQuarter, parseAsks, quarterOf, recentQuarters, type QuarterKind, type DellRow, type DellFilter,
} from "@/lib/dell-leverage";
import {
  draftDellQuarterSummaryFn, fetchDellQuarterSummaryFn, saveDellQuarterSummaryFn,
  type DellQuarterSummaryData, type QuarterBoxData,
} from "@/utils/dell-leverage.functions";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { canonicalOwnerName } from "@/lib/user-ownership";
import { matchesQuarterMotion, quarterBulletMotion } from "@/lib/quarter-bullet-motion";
import type { FinancialCompany } from "@/lib/dell-financial";
import { DellFinancialReview } from "./DellFinancialReview";

type BoxMeta = {
  title: string;
  primaryLabel: string;
  primaryPlaceholder: string;
  primaryTone: string;
  concernPlaceholder: string;
};

const META: Record<QuarterKind, BoxMeta> = {
  past: {
    title: "Last quarter",
    primaryLabel: "Positive",
    primaryPlaceholder: "One bullet per line — new contracts, deployments, growth…",
    primaryTone: "text-good-foreground",
    concernPlaceholder: "One request per line — help with stalled progress, introductions, decisions…",
  },
  next: {
    title: "Next quarter",
    primaryLabel: "Things to watch",
    primaryPlaceholder: "One bullet per line — contract renewal dates, important pilots, key decisions…",
    primaryTone: "text-cold-foreground",
    concernPlaceholder: "One request per line — sponsor introductions, upcoming decisions, support needed…",
  },
};

function BulletGroup({ label, tone, items, empty, muted, rows, motion }: {
  label: string; tone: string; items: string[]; empty: string; muted?: boolean; rows: DellRow[]; motion: DellFilter["motion"];
}) {
  const visible = items.filter((item) => matchesQuarterMotion(quarterBulletMotion(item, rows), motion));
  return <div>
    <p className={cn("text-[11px] font-semibold uppercase tracking-wide", tone)}>{label}</p>
    {visible.length ? (
      <ul className={cn("mt-1 list-disc space-y-1 pl-4 text-xs leading-snug", muted ? "text-muted-foreground" : "text-foreground")}>
        {visible.map((item) => {
          const motion = quarterBulletMotion(item, rows);
          return <li key={item} title={motion ?? undefined} className={cn("marker:text-base",
            motion === "Sell-In" && "marker:text-[var(--motion-sell-in)]",
            motion === "Sell-With" && "marker:text-[var(--motion-sell-with)]",
          )}>{item}</li>;
        })}
      </ul>
    ) : (
      <p className="mt-1 text-xs text-muted-foreground">{items.length ? "No bullets for this selection." : empty}</p>
    )}
  </div>;
}

function QuarterBox({ quarter, kind, saved, onSaved, rows, motion }: {
  quarter: string; kind: QuarterKind; saved: QuarterBoxData; onSaved: () => void; rows: DellRow[]; motion: DellFilter["motion"];
}) {
  const meta = META[kind];
  const badge = kind === "past" ? formatQuarter(quarter) : formatQuarter(nextQuarter(quarter));
  const saveFn = useServerFn(saveDellQuarterSummaryFn);
  const draftFn = useServerFn(draftDellQuarterSummaryFn);

  const savedPrimary = kind === "past" ? saved.positive : saved.watch;
  const savedConcern = saved.concerning;

  const [draft, setDraft] = useState<{ primary: string[]; concerning: string[] } | null>(null);
  const [editing, setEditing] = useState(false);
  const [primaryText, setPrimaryText] = useState("");
  const [concernText, setConcernText] = useState("");
  const [saving, setSaving] = useState(false);
  const [drafting, setDrafting] = useState(false);

  // Clear transient edits/drafts when switching quarters.
  useEffect(() => { setDraft(null); setEditing(false); }, [quarter]);

  const openEdit = (p: string[], c: string[]) => {
    setPrimaryText(p.join("\n"));
    setConcernText(c.join("\n"));
    setEditing(true);
  };

  const runDraft = async () => {
    setDrafting(true);
    try {
      const r = await draftFn({ data: { quarter, kind } });
      if (r.error) { toast.error(r.error); return; }
      const primary = kind === "past" ? r.positive : r.watch;
      const concerning = r.concerning;
      if (!primary.length && !concerning.length) {
        toast.error("V.I.C. didn't find enough recent activity to draft this summary.");
        return;
      }
      if (editing) {
        setPrimaryText(primary.join("\n"));
        setConcernText(concerning.join("\n"));
      } else {
        setDraft({ primary, concerning });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "V.I.C. couldn't draft right now.");
    } finally {
      setDrafting(false);
    }
  };

  const saveBullets = async (primary: string[], concerning: string[]) => {
    setSaving(true);
    try {
      const r = await saveFn({
        data: {
          quarter,
          kind,
          ...(kind === "past" ? { positive: primary } : { watch: primary }),
          concerning,
        },
      });
      if (!r.ok) { toast.error(r.error || "Couldn't save summary."); return; }
      setDraft(null);
      setEditing(false);
      toast.success(`${meta.title} summary saved`);
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save summary.");
    } finally {
      setSaving(false);
    }
  };

  const hasSaved = savedPrimary.length > 0 || savedConcern.length > 0;
  const draftLabel = `${drafting ? "Drafting with V.I.C." : draft ? "Redraft with V.I.C." : "Draft with V.I.C."} — ${meta.title}`;
  const draftBtn = (
    <Tooltip><TooltipTrigger asChild>
      <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label={draftLabel} disabled={saving || drafting} onClick={() => void runDraft()}>
        {drafting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
      </Button>
    </TooltipTrigger><TooltipContent>{draftLabel}</TooltipContent></Tooltip>
  );

  return <div className="flex min-w-0 flex-col rounded-lg border border-border bg-card/60 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
      <div className="flex items-center gap-2">
        <h3 className="font-display text-sm font-semibold text-foreground">{meta.title}</h3>
        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{badge}</span>
      </div>
    </div>

    {editing ? (
      <div className="mt-3 space-y-3">
        <div>
          <label className={cn("mb-1 block text-[11px] font-semibold uppercase tracking-wide", meta.primaryTone)} htmlFor={`${kind}-primary`}>
            {meta.primaryLabel}
          </label>
          <Textarea id={`${kind}-primary`} value={primaryText} onChange={(e) => setPrimaryText(e.target.value)}
            rows={4} className="text-xs" placeholder={meta.primaryPlaceholder} />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-hot-foreground" htmlFor={`${kind}-concern`}>
            Concerns/asks
          </label>
          <Textarea id={`${kind}-concern`} value={concernText} onChange={(e) => setConcernText(e.target.value)}
            rows={3} className="text-xs" placeholder={meta.concernPlaceholder} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" className="h-7 px-2.5 text-xs" disabled={saving || drafting}
            onClick={() => void saveBullets(parseAsks(primaryText), parseAsks(concernText))}>
            {saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving || drafting} onClick={() => setEditing(false)}>Cancel</Button>
          {draftBtn}
          {hasSaved && saved.updatedBy && <p className="text-[11px] text-muted-foreground">Last updated by {canonicalOwnerName(saved.updatedBy)}{saved.updatedAt ? ` · ${saved.updatedAt.slice(0, 10)}` : ""}</p>}
        </div>
      </div>
    ) : draft ? (
      <div className="mt-3 flex flex-1 flex-col justify-between gap-3">
        <div className="space-y-3">
          <BulletGroup rows={rows} motion={motion} label={meta.primaryLabel} tone={meta.primaryTone} items={draft.primary} empty="None suggested." muted />
          <BulletGroup rows={rows} motion={motion} label="Concerns/asks" tone="text-hot-foreground" items={draft.concerning} empty="None suggested." muted />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-border pt-2.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Sparkles className="h-3 w-3" />V.I.C. draft — not saved
          </span>
          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={saving}
            onClick={() => void saveBullets(draft.primary, draft.concerning)}>
            {saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving} onClick={() => setDraft(null)}>
            <X className="mr-1 h-3 w-3" />Discard
          </Button>
        </div>
      </div>
    ) : (
      <div className="mt-3 flex flex-1 flex-col justify-between gap-3">
        <div className="space-y-3">
          <BulletGroup rows={rows} motion={motion} label={meta.primaryLabel} tone={meta.primaryTone} items={savedPrimary} empty={`No ${meta.primaryLabel.toLowerCase()} noted yet.`} />
          <BulletGroup rows={rows} motion={motion} label="Concerns/asks" tone="text-hot-foreground" items={savedConcern} empty="No requests noted yet." />
        </div>
      </div>
    )}
    <div className="mt-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1 pt-3">
      {!editing && <Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="h-6 w-6 shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label={`Edit ${meta.title} summary`} disabled={saving || drafting}
        onClick={() => openEdit(draft ? draft.primary : savedPrimary, draft ? draft.concerning : savedConcern)}>
        <Pencil className="h-3 w-3" />
      </Button></TooltipTrigger><TooltipContent>Edit {meta.title} summary</TooltipContent></Tooltip>}
    </div>
  </div>;
}

export function DellQuarterSummary({ rows, financialCompanies, motion }: { rows: DellRow[]; financialCompanies: FinancialCompany[]; motion: DellFilter["motion"] }) {
  const { email, ready } = useAuth();
  const qc = useQueryClient();
  const current = useMemo(() => quarterOf(), []);
  const [quarter, setQuarter] = useState(current);
  const [expanded, setExpanded] = useState(true);

  const q = useQuery<DellQuarterSummaryData>({
    queryKey: ["dell-quarter-summary", quarter],
    queryFn: () => fetchDellQuarterSummaryFn({ data: { quarter } }),
    enabled: ready && !!email,
    staleTime: 60_000,
  });

  const quarterOptions = useMemo(() => {
    const set = new Set<string>([...recentQuarters(current, 5, 1), ...(q.data?.savedQuarters ?? [])]);
    return [...set].sort().reverse();
  }, [current, q.data?.savedQuarters]);

  const refresh = () => void qc.invalidateQueries({ queryKey: ["dell-quarter-summary", quarter] });
  const empty: QuarterBoxData = { positive: [], watch: [], concerning: [], updatedBy: "", updatedAt: "" };

  return <Card className="border-border"><CardContent className="p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-display text-base font-semibold text-foreground">Quarterly summary</h2>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
      <div hidden={!expanded}><Select value={quarter} onValueChange={setQuarter}>
        <SelectTrigger className="h-8 w-52 text-xs" aria-label="Review quarter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {quarterOptions.map((qk) => (
            <SelectItem key={qk} value={qk}>
              {formatQuarter(qk)} → {formatQuarter(nextQuarter(qk))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select></div>
      <Button variant="ghost" size="sm" className="h-8 gap-1.5 text-xs" aria-expanded={expanded} aria-controls="dell-quarter-summary-content" onClick={() => setExpanded((open) => !open)}>
        {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        {expanded ? "Hide" : "Show"}
      </Button>
      </div>
    </div>
    <div id="dell-quarter-summary-content" hidden={!expanded}>
    {q.data?.error && <p className="mt-2 text-xs text-muted-foreground">Saved summaries couldn't be loaded right now.</p>}
    <div className={cn("mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3", motion === "Both" && "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.55fr)]")}>
      <QuarterBox rows={rows} motion={motion} quarter={quarter} kind="past" saved={q.data?.past ?? empty} onSaved={refresh} />
      <QuarterBox rows={rows} motion={motion} quarter={quarter} kind="next" saved={q.data?.next ?? empty} onSaved={refresh} />
      <DellFinancialReview companies={financialCompanies} motion={motion} />
    </div>
    </div>
  </CardContent></Card>;
}