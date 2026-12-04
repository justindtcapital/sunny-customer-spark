import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Loader2, Pencil, Plus, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { type DellFilter, type DellMotion, type DellRow } from "@/lib/dell-leverage";
import {
  addRecentInvestment, cycleInvestmentBulletMotion, editInvestmentBulletText, formatInvestmentMonth,
  investmentBulletMotions, investmentBulletText, matchesInvestmentMotion, recentDellInvestments,
  removeRecentInvestment, searchInvestmentCompanies, toggleRecentInvestment, visibleRecentInvestments,
  type DellInvestmentFact, type InvestmentSection, type RecentDellInvestment,
} from "@/lib/dell-investment-summary";
import {
  fetchDellInvestmentSummaryFn, saveDellInvestmentSummaryFn,
  type DellInvestmentSummaryData, type InvestmentSectionBoxData,
} from "@/utils/dell-leverage.functions";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { canonicalOwnerName } from "@/lib/user-ownership";

const EMPTY_BOX: InvestmentSectionBoxData = { bullets: [], companyNotes: {}, hiddenCompanies: [], addedCompanies: [], updatedBy: "", updatedAt: "" };

function MotionDots({ motions, showNeutral = false, fixedWidth = false, centered = false }: { motions: DellMotion[]; showNeutral?: boolean; fixedWidth?: boolean; centered?: boolean }) {
  const topOffset = centered ? "" : "mt-1";
  if (!motions.length) {
    return showNeutral ? (
      <span aria-hidden="true" className={fixedWidth ? `${centered ? "" : "mt-1.5"} inline-flex w-[1.125rem] shrink-0 items-center` : `${centered ? "" : "mt-1.5"} inline-flex shrink-0 items-center`}>
        <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
      </span>
    ) : null;
  }
  const label = motions.join(" + ");
  return <span className={fixedWidth ? `${topOffset} inline-flex w-[1.125rem] shrink-0 items-center gap-0.5` : `${topOffset} inline-flex shrink-0 items-center gap-0.5`} title={label} aria-label={label}>
    {motions.includes("Sell-In") && <span className="h-2 w-2 rounded-full bg-[var(--motion-sell-in)]" />}
    {motions.includes("Sell-With") && <span className="h-2 w-2 rounded-full bg-[var(--motion-sell-with)]" />}
  </span>;
}

function InvestmentBulletList({ items, rows, motion, empty, useMotionDots }: {
  items: string[]; rows: DellRow[]; motion: DellFilter["motion"]; empty: string; useMotionDots: boolean;
}) {
  const visible = useMotionDots ? items.filter((item) => matchesInvestmentMotion(investmentBulletMotions(item, rows), motion)) : items;
  if (!visible.length) {
    return <p className="text-xs text-muted-foreground">{items.length ? "No bullets for this selection." : empty}</p>;
  }
  if (!useMotionDots) {
    return <ul className="list-disc space-y-1 pl-4 text-xs leading-snug text-foreground">
      {visible.map((item) => <li key={item}>{investmentBulletText(item)}</li>)}
    </ul>;
  }
  return <ul className="space-y-1.5 text-xs leading-snug text-foreground">
    {visible.map((item) => {
      const motions = investmentBulletMotions(item, rows);
      return <li key={item} className="flex items-start gap-2">
        <MotionDots motions={motions} showNeutral />
        <span className="min-w-0 flex-1 break-words">{investmentBulletText(item)}</span>
      </li>;
    })}
  </ul>;
}

function InvestmentBulletEditor({ items, onChange, rows, label, placeholder, disabled, allowMotionToggle }: {
  items: string[]; onChange: (items: string[]) => void; rows: DellRow[];
  label: string; placeholder: string; disabled: boolean; allowMotionToggle: boolean;
}) {
  const replace = (index: number, value: string) => onChange(items.map((item, i) => (i === index ? value : item)));
  return <div className="space-y-1.5">
    {items.map((item, index) => {
      const motions = allowMotionToggle ? investmentBulletMotions(item, rows) : [];
      const motionLabel = motions.length ? motions.join(" + ") : "Neutral";
      return <div key={index} className="flex items-start gap-1">
        {allowMotionToggle && (
          <Tooltip><TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon" disabled={disabled}
              aria-label={`${label} bullet ${index + 1}: ${motionLabel}. Click to change motion`}
              className="mt-1 h-7 w-7 shrink-0"
              onClick={() => replace(index, cycleInvestmentBulletMotion(item, rows))}>
              <MotionDots motions={motions} showNeutral />
            </Button>
          </TooltipTrigger><TooltipContent>{motionLabel} — click to cycle</TooltipContent></Tooltip>
        )}
        <Textarea aria-label={`${label} bullet ${index + 1}`} value={investmentBulletText(item)} disabled={disabled}
          onChange={(e) => replace(index, editInvestmentBulletText(item, e.target.value))}
          rows={2} className="min-w-0 flex-1 text-xs" placeholder={placeholder} />
        <Button type="button" variant="ghost" size="icon" disabled={disabled} className="mt-1 h-7 w-7 shrink-0 text-muted-foreground"
          aria-label={`Remove ${label} bullet ${index + 1}`} onClick={() => onChange(items.filter((_, i) => i !== index))}>
          <X className="h-3 w-3" />
        </Button>
      </div>;
    })}
    <Button type="button" variant="ghost" size="sm" disabled={disabled} className="h-7 gap-1 text-xs text-muted-foreground"
      aria-label={`Add ${label} bullet`} onClick={() => onChange([...items, ""])}><Plus className="h-3 w-3" />Add bullet</Button>
  </div>;
}

function InvestmentBox({ title, badge, section, year, saved, loading, onSaved, rows, recentRows, facts, motion, empty, placeholder, allowMotionToggle, recentList, allRecentList }: {
  title: string; badge?: string; section: InvestmentSection; year: number; saved: InvestmentSectionBoxData; loading: boolean; onSaved: (section: InvestmentSection, box: InvestmentSectionBoxData) => void;
  rows: DellRow[]; recentRows?: DellRow[]; facts?: DellInvestmentFact[]; motion: DellFilter["motion"]; empty: string; placeholder: string; allowMotionToggle: boolean;
  recentList?: RecentDellInvestment[]; allRecentList?: RecentDellInvestment[];
}) {
  const saveFn = useServerFn(saveDellInvestmentSummaryFn);
  const [editing, setEditing] = useState(false);
  const [bullets, setBullets] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [draftHidden, setDraftHidden] = useState<string[]>([]);
  const [draftAdded, setDraftAdded] = useState<string[]>([]);
  const [companySearch, setCompanySearch] = useState("");
  const [saving, setSaving] = useState(false);

  const openEdit = () => {
    setBullets([...saved.bullets]);
    setNotes({ ...saved.companyNotes });
    setDraftHidden([...saved.hiddenCompanies]);
    setDraftAdded([...saved.addedCompanies]);
    setCompanySearch("");
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await saveFn({
        data: { year, section, bullets, ...(section === "recent" ? { companyNotes: notes, hiddenCompanies: draftHidden, addedCompanies: draftAdded } : {}) },
      });
      if (!r.ok) { toast.error(r.error || "Couldn't save summary."); return; }
      onSaved(section, r.box);
      setEditing(false);
      toast.success(`${title} saved`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save summary.");
    } finally {
      setSaving(false);
    }
  };

  const hasSaved = saved.bullets.length > 0 || Object.keys(saved.companyNotes).length > 0 || saved.hiddenCompanies.length > 0 || saved.addedCompanies.length > 0;
  const shownRecent = section === "recent" ? visibleRecentInvestments(recentList ?? [], saved.hiddenCompanies) : [];
  const editRecentAll = useMemo(
    () => (section === "recent" && editing ? recentDellInvestments(recentRows ?? [], facts ?? [], year, "Both", draftAdded) : []),
    [section, editing, recentRows, facts, year, draftAdded],
  );
  const includedRecent = section === "recent" && editing ? visibleRecentInvestments(editRecentAll, draftHidden) : [];
  const excludedRecent = section === "recent" && editing
    ? editRecentAll.filter((inv) => !inv.manual && draftHidden.includes(inv.companyKey))
    : [];
  const searchResults = useMemo(
    () => (section === "recent" && editing
      ? searchInvestmentCompanies(facts ?? [], recentRows ?? [], year, companySearch, includedRecent.map((inv) => inv.companyKey), draftHidden)
      : []),
    [section, editing, facts, recentRows, year, companySearch, includedRecent, draftHidden],
  );

  const handleAddCompany = (companyKey: string, isAuto: boolean) => {
    const next = addRecentInvestment(draftAdded, draftHidden, companyKey, isAuto);
    setDraftAdded(next.added);
    setDraftHidden(next.hidden);
    setCompanySearch("");
  };

  const handleRemoveCompany = (inv: RecentDellInvestment) => {
    const next = removeRecentInvestment(draftAdded, draftHidden, inv.companyKey, Boolean(inv.manual));
    setDraftAdded(next.added);
    setDraftHidden(next.hidden);
  };

  return <div className="flex min-w-0 flex-col rounded-lg border border-border bg-card/60 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
      <div className="flex items-center gap-2">
        <h3 className="font-display text-sm font-semibold text-foreground">{title}</h3>
        {badge && <span className="whitespace-nowrap rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{badge}</span>}
      </div>
    </div>

    {loading && !editing ? (
      <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
    ) : editing ? (
      <div className="mt-3 space-y-3">
        <div>
          {section === "recent" && <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Summary</p>}
          <InvestmentBulletEditor items={bullets} onChange={setBullets} rows={rows} label={title}
            placeholder={placeholder} disabled={saving} allowMotionToggle={allowMotionToggle} />
        </div>
        {section === "recent" && (!!facts?.length || !!editRecentAll.length) && (
          <div className="space-y-1.5 border-t border-border pt-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">CY {year} companies</p>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <Input value={companySearch} disabled={saving} onChange={(e) => setCompanySearch(e.target.value)}
                aria-label="Search portfolio companies to add"
                placeholder="Search portfolio companies to add…" className="h-7 pl-6 pr-6 text-xs" />
              {companySearch && (
                <button type="button" disabled={saving} aria-label="Clear company search" onClick={() => setCompanySearch("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            {companySearch.trim() && (
              <div className="max-h-44 overflow-y-auto rounded-md border border-border bg-background p-1">
                {searchResults.length ? searchResults.map((hit) => {
                  const hitMeta = [hit.stage, formatInvestmentMonth(hit.date)].filter(Boolean).join(" · ");
                  return (
                    <button key={hit.companyKey} type="button" disabled={saving || hit.alreadyIncluded}
                      onClick={() => handleAddCompany(hit.companyKey, hit.isAuto)}
                      className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-muted disabled:cursor-default disabled:opacity-60">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <MotionDots motions={hit.motions} showNeutral centered />
                        <span className="truncate font-medium text-foreground">{hit.company}</span>
                        {hitMeta && <span className="shrink-0 text-[11px] text-muted-foreground">{hitMeta}</span>}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {hit.alreadyIncluded ? "In list" : hit.isHidden ? "Restore" : "+ Add"}
                      </span>
                    </button>
                  );
                }) : (
                  <p className="px-1.5 py-1 text-[11px] text-muted-foreground">No matching portfolio companies.</p>
                )}
              </div>
            )}
            {includedRecent.length ? (
              <div className="space-y-1.5">
                {includedRecent.map((inv) => {
                  const meta = [inv.stage, formatInvestmentMonth(inv.date)].filter(Boolean).join(" · ");
                  return <div key={inv.companyKey} className="flex flex-col gap-1 2xl:flex-row 2xl:items-center 2xl:justify-between 2xl:gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 text-xs">
                      <Checkbox className="h-3 w-3 shrink-0" checked disabled={saving}
                        aria-label={inv.manual ? `Remove ${inv.company} from recent investments` : `Include ${inv.company} in recent investments`}
                        onCheckedChange={(v) => { if (v !== true) handleRemoveCompany(inv); }} />
                      <MotionDots motions={inv.motions} showNeutral centered />
                      <span className="truncate font-medium text-foreground" title={inv.company}>{inv.company}</span>
                      {meta && <span className="shrink-0 text-[11px] text-muted-foreground">{meta}</span>}
                    </div>
                    <Input value={notes[inv.companyKey] ?? ""} disabled={saving}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [inv.companyKey]: e.target.value }))}
                      aria-label={`Summary note for ${inv.company}`}
                      placeholder="Add note…" className="h-7 text-xs 2xl:w-44 2xl:shrink-0" />
                  </div>;
                })}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">No companies selected.</p>
            )}
            {!!excludedRecent.length && (
              <div className="mt-2 border-t border-border pt-2">
                <p className="mb-1 text-[10px] font-medium text-muted-foreground">Hidden companies</p>
                {excludedRecent.map((inv) => (
                  <label key={inv.companyKey} className="flex min-w-0 cursor-pointer items-center gap-1.5 py-1 text-xs text-muted-foreground">
                    <Checkbox className="h-3 w-3 shrink-0" checked={false} disabled={saving}
                      aria-label={`Include ${inv.company} in recent investments`}
                      onCheckedChange={(v) => setDraftHidden((h) => toggleRecentInvestment(h, inv.companyKey, v === true))} />
                    <MotionDots motions={inv.motions} showNeutral centered />
                    <span className="min-w-0 truncate" title={inv.company}>{inv.company}</span>
                    <span className="shrink-0 text-[11px]">
                      {[inv.stage, formatInvestmentMonth(inv.date)].filter(Boolean).join(" · ")}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" className="h-7 px-2.5 text-xs" disabled={saving} onClick={() => void save()}>
            {saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
          {hasSaved && saved.updatedBy && (
            <p className="text-[11px] text-muted-foreground">
              Last updated by {canonicalOwnerName(saved.updatedBy)}{saved.updatedAt ? ` · ${saved.updatedAt.slice(0, 10)}` : ""}
            </p>
          )}
        </div>
      </div>
    ) : (
      <div className="mt-3 flex flex-1 flex-col gap-3">
        {section === "recent" && (
          shownRecent.length ? (
            <ul className="space-y-1.5 text-xs leading-snug text-foreground">
              {shownRecent.map((inv) => {
                const note = saved.companyNotes[inv.companyKey];
                const meta = [inv.stage, formatInvestmentMonth(inv.date)].filter(Boolean).join(" · ");
                return <li key={inv.companyKey} className="flex items-start gap-2">
                  <MotionDots motions={inv.motions} showNeutral fixedWidth />
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">{inv.company}</span>
                      {meta && <span className="text-[11px] text-muted-foreground">{" · "}{meta}</span>}
                    </span>
                    {note && <span className="ml-auto max-w-full break-words text-right text-foreground">{note}</span>}
                  </div>
                </li>;
              })}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              {recentList?.length
                ? "No companies selected."
                : allRecentList?.length
                  ? "No recent investments for this selection."
                  : `No CY ${year} investments recorded for companies with Dell workstreams yet.`}
            </p>
          )
        )}
        {(section !== "recent" || saved.bullets.length > 0) && (
          <div className={section === "recent" ? "border-t border-border pt-2.5" : undefined}>
            {section === "recent" && <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Summary</p>}
            <InvestmentBulletList items={saved.bullets} rows={rows} motion={motion} empty={empty} useMotionDots={allowMotionToggle} />
          </div>
        )}
      </div>
    )}

    <div className="mt-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1 pt-3">
      {!editing && (
        <Tooltip><TooltipTrigger asChild>
          <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0 text-muted-foreground/60 hover:text-foreground"
            aria-label={`Edit ${title}`} disabled={saving || loading} onClick={openEdit}>
            <Pencil className="h-3 w-3" />
          </Button>
        </TooltipTrigger><TooltipContent>Edit {title}</TooltipContent></Tooltip>
      )}
    </div>
  </div>;
}

export function DellInvestmentSummary({ rows, allRows, facts, motion }: {
  rows: DellRow[]; allRows: DellRow[]; facts: DellInvestmentFact[]; motion: DellFilter["motion"];
}) {
  const { email, ready } = useAuth();
  const qc = useQueryClient();
  const year = useMemo(() => new Date().getUTCFullYear(), []);
  const [expanded, setExpanded] = useState(true);

  const q = useQuery<DellInvestmentSummaryData>({
    queryKey: ["dell-investment-summary", year],
    queryFn: () => fetchDellInvestmentSummaryFn({ data: { year } }),
    enabled: ready && !!email,
    staleTime: 60_000,
  });

  const addedCompanies = q.data?.recent.addedCompanies ?? [];
  const allRecent = useMemo(() => recentDellInvestments(rows, facts, year, "Both", addedCompanies), [rows, facts, year, addedCompanies]);
  const visibleRecent = useMemo(() => recentDellInvestments(rows, facts, year, motion, addedCompanies), [rows, facts, year, motion, addedCompanies]);
  const refresh = (section: InvestmentSection, box: InvestmentSectionBoxData) => {
    qc.setQueryData<DellInvestmentSummaryData>(["dell-investment-summary", year], (prev) => ({
      year,
      recent: prev?.recent ?? EMPTY_BOX,
      watch: prev?.watch ?? EMPTY_BOX,
      observations: prev?.observations ?? EMPTY_BOX,
      error: "",
      [section]: box,
    }));
    void qc.invalidateQueries({ queryKey: ["dell-investment-summary", year] });
  };
  const loading = q.isPending && ready && !!email;

  return <Card className="border-border"><CardContent className="p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-display text-base font-semibold text-foreground">Relevant investment summary - Dell alignment</h2>
      <Button variant="ghost" size="sm" className="ml-auto h-8 gap-1.5 text-xs"
        aria-expanded={expanded} aria-controls="dell-investment-summary-content"
        onClick={() => setExpanded((open) => !open)}>
        {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        {expanded ? "Hide" : "Show"}
      </Button>
    </div>
    <div id="dell-investment-summary-content" hidden={!expanded}>
      {q.data?.error && <p className="mt-2 text-xs text-muted-foreground">Saved investment summary couldn't be loaded right now.</p>}
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <InvestmentBox title="Recent investments" badge={`CY ${year}`} section="recent" year={year}
          saved={q.data?.recent ?? EMPTY_BOX} loading={loading} onSaved={refresh} rows={allRows} recentRows={rows} facts={facts} motion={motion}
          empty="No summary bullets yet." placeholder={`Summarize CY ${year} investments in Dell-engaged PortCos…`}
          allowMotionToggle recentList={visibleRecent} allRecentList={allRecent} />
        <InvestmentBox title="Investments expected" badge={`CY ${year + 1}`} section="watch" year={year}
          saved={q.data?.watch ?? EMPTY_BOX} loading={loading} onSaved={refresh} rows={allRows} motion={motion}
          empty="No expected investments noted yet." placeholder={`Add portfolio investments expected in CY ${year + 1} relevant to Dell…`}
          allowMotionToggle />
        <InvestmentBox title="Relevant market observations" section="observations" year={year}
          saved={q.data?.observations ?? EMPTY_BOX} loading={loading} onSaved={refresh} rows={allRows} motion={motion}
          empty="No market observations noted yet." placeholder="Add a relevant market observation…"
          allowMotionToggle={false} />
      </div>
    </div>
  </CardContent></Card>;
}