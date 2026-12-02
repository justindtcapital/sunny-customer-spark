import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/lib/auth-context";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatCompactRevenue, formatEditableRevenue, formatExactRevenue, parseRevenue, revenueYears,
  financialRowKey, visibleFinancialCompanies, toggleFinancialCompany, parseHiddenFinancialCompanies,
  type FinancialCompany, type RevenueTrend,
} from "@/lib/dell-financial";
import { DELL_MOTIONS, type DellFilter } from "@/lib/dell-leverage";
import { matchesQuarterMotion } from "@/lib/quarter-bullet-motion";
import { cn } from "@/lib/utils";
import { canonicalOwnerName } from "@/lib/user-ownership";
import { fetchDellRevenuesFn, saveDellRevenuesFn } from "@/utils/dell-leverage.functions";

const cellKey = (companyKey: string, year: number, motion: string) => `${companyKey}:${year}:${motion}`;
const rowKey = financialRowKey;

export function DellFinancialReview({ companies, motion = "Both" }: { companies: FinancialCompany[]; motion?: DellFilter["motion"] }) {
  const { email } = useAuth();
  const visibilityKey = email ? `vp-dollar-trending-hidden:${email.toLowerCase()}` : null;
  const [hidden, setHidden] = useState<string[]>([]);
  const [draftHidden, setDraftHidden] = useState<string[]>([]);
  useEffect(() => {
    try { setHidden(visibilityKey ? parseHiddenFinancialCompanies(localStorage.getItem(visibilityKey)) : []); }
    catch { setHidden([]); }
    setEditing(false);
  }, [visibilityKey]);
  const years = useMemo(() => revenueYears(), []);
  const orderedYears = useMemo(() => [years.previous, years.current] as const, [years]);
  const fetchFn = useServerFn(fetchDellRevenuesFn);
  const saveFn = useServerFn(saveDellRevenuesFn);
  const qc = useQueryClient();
  const queryKey = ["dell-financial-review", years.current];
  const q = useQuery({ queryKey, queryFn: () => fetchFn({ data: { year: years.current } }), staleTime: 60_000 });
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [baseline, setBaseline] = useState<Record<string, number | null>>({});
  const [trends, setTrends] = useState<Record<string, RevenueTrend>>({});
  const [trendBaseline, setTrendBaseline] = useState<Record<string, RevenueTrend>>({});
  const [saving, setSaving] = useState(false);
  const saved = useMemo(() => new Map((q.data?.entries || []).map((r) => [cellKey(r.companyKey, r.year, r.motion), r.revenue])), [q.data]);
  const savedTrends = useMemo(() => new Map((q.data?.notes || []).map((r) => [rowKey(r.companyKey, r.motion), r.trend])), [q.data]);

  const edit = () => {
    const next: Record<string, string> = {};
    const original: Record<string, number | null> = {};
    const nextTrends: Record<string, RevenueTrend> = {};
    const origTrends: Record<string, RevenueTrend> = {};
    for (const company of companies) {
      for (const year of orderedYears) {
        const key = cellKey(company.key, year, company.motion);
        const value = saved.get(key) ?? null;
        next[key] = formatEditableRevenue(value);
        original[key] = value;
      }
      const rk = rowKey(company.key, company.motion);
      const trend = savedTrends.get(rk) ?? null;
      nextTrends[rk] = trend;
      origTrends[rk] = trend;
    }
    setValues(next); setBaseline(original);
    setTrends(nextTrends); setTrendBaseline(origTrends);
    setDraftHidden([...hidden]);
    setEditing(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      // Check storage before saving revenue so a preference failure keeps the edit buffer intact.
      if (visibilityKey) {
        const previous = localStorage.getItem(visibilityKey);
        localStorage.setItem(visibilityKey, previous || "[]");
      }
      const entries = companies.flatMap((company) => orderedYears.flatMap((year) => {
        const key = cellKey(company.key, year, company.motion);
        const revenue = parseRevenue(values[key] || "");
        return revenue === baseline[key] ? [] : [{ companyKey: company.key, motion: company.motion, year, revenue }];
      }));
      const notes = companies.flatMap((company) => {
        const rk = rowKey(company.key, company.motion);
        const trend = trends[rk] ?? null;
        const prev = trendBaseline[rk] ?? null;
        return trend === prev ? [] : [{ companyKey: company.key, motion: company.motion, year: years.current, trend }];
      });
      if (entries.length || notes.length) {
        const result = await saveFn({ data: { entries, notes } });
        if (!result.ok) throw new Error(result.error);
        await qc.invalidateQueries({ queryKey });
      }
      if (visibilityKey) localStorage.setItem(visibilityKey, JSON.stringify(draftHidden));
      setHidden([...draftHidden]);
      setEditing(false);
      toast.success("Dollar trending saved");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Dollar trending couldn't be saved."); }
    finally { setSaving(false); }
  };

  const byMotion = useMemo(() => DELL_MOTIONS.filter((m) => matchesQuarterMotion(m, motion)).map((motion) => ({
    motion,
    list: visibleFinancialCompanies(companies.filter((c) => c.motion === motion), editing ? draftHidden : hidden),
    excluded: editing ? companies.filter((c) => c.motion === motion && draftHidden.includes(rowKey(c.key, c.motion))) : [],
  })), [companies, motion, editing, draftHidden, hidden]);
  const prevLabel = String(years.previous).slice(-2);
  const currLabel = `${String(years.current).slice(-2)} YTD`;

  return <div className="@container flex min-w-0 flex-col rounded-lg border border-border bg-card/60 p-3">
    <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
      <h3 className="font-display text-sm font-semibold text-foreground">Dollar trending</h3>
    </div>
    {q.isPending ? <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
      : q.isError || q.data?.error ? <p className="mt-3 text-xs text-muted-foreground">Dollar trending is unavailable.</p>
      : !companies.length ? <p className="mt-3 text-xs text-muted-foreground">No companies in Existing.</p>
      : <div className={cn("mt-2.5 grid grid-cols-1 gap-4", byMotion.length > 1 && "@[480px]:grid-cols-2")}>
        {byMotion.map(({ motion, list, excluded }, groupIdx) => (
          <div key={motion} className={cn("min-w-0", groupIdx === 1 && "@[480px]:border-l @[480px]:border-border/70 @[480px]:pl-4")}>
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              <span className={cn("h-1.5 w-1.5 rounded-full", motion === "Sell-In" ? "bg-[var(--motion-sell-in)]" : "bg-[var(--motion-sell-with)]")} />
              {motion}
            </div>
            {list.length ? <table className="w-full table-fixed text-[11px] leading-tight">
              <colgroup>
                <col className={editing ? "w-[36%]" : "w-[42%]"} />
                <col className={editing ? "w-[22%]" : "w-[23%]"} />
                <col className={editing ? "w-[24%]" : "w-[25%]"} />
                <col className={editing ? "w-[18%]" : "w-[10%]"} />
              </colgroup>
              <thead><tr className="border-b border-border text-[10px] text-muted-foreground">
                <th className="pb-1 pr-1 text-left font-medium">Company</th>
                <th className="pb-1 px-1 text-right font-medium tabular-nums">{prevLabel}</th>
                <th className="pb-1 px-1 text-right font-medium tabular-nums whitespace-nowrap">{currLabel}</th>
                <th className="pb-1 pl-0.5 text-center font-medium"><span className="sr-only">Trend</span></th>
              </tr></thead>
              <tbody>{list.map((company) => {
                const rk = rowKey(company.key, company.motion);
                const savedTrend = savedTrends.get(rk) ?? null;
                const activeTrend = trends[rk] ?? null;
                return <tr key={rk} className="border-b border-border/50 last:border-0">
                  <td className="py-1 pr-1 align-middle font-medium text-foreground" title={company.name}>
                    <span className="flex min-w-0 items-center gap-1">
                      {editing && <Checkbox className="h-3 w-3 shrink-0" checked disabled={saving}
                        aria-label={`Show ${company.name} in ${motion} dollar trending`}
                        onCheckedChange={(v) => setDraftHidden((h) => toggleFinancialCompany(h, company, v === true))} />}
                      <span className="min-w-0 truncate">{company.name}</span>
                    </span>
                  </td>
                  {orderedYears.map((year, idx) => {
                    const key = cellKey(company.key, year, company.motion);
                    const val = saved.get(key) ?? null;
                    return <td key={year} className={cn("px-1 py-1 text-right align-middle tabular-nums whitespace-nowrap", idx === 0 ? "text-muted-foreground" : "text-foreground")}>
                      {editing ? <Input aria-label={`${company.name} ${motion} ${year} dollars`} value={values[key] || ""} placeholder="—"
                        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} disabled={saving}
                        className="h-6 min-w-0 px-1 text-right text-[11px] tabular-nums" />
                        : <span title={formatExactRevenue(val) || undefined}>{formatCompactRevenue(val)}</span>}
                    </td>;
                  })}
                  <td className="py-1 pl-0.5 text-center align-middle">
                    {editing ? <div className="inline-flex items-center justify-center gap-0.5">
                      <button type="button" disabled={saving} aria-label={`${company.name} ${motion} trending up`} aria-pressed={activeTrend === "up"}
                        onClick={() => setTrends((t) => ({ ...t, [rk]: t[rk] === "up" ? null : "up" }))}
                        className={cn("inline-flex h-5 w-5 items-center justify-center rounded transition-colors",
                          activeTrend === "up" ? "bg-good text-good-foreground" : "text-muted-foreground/45 hover:bg-muted hover:text-good-foreground")}>
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button type="button" disabled={saving} aria-label={`${company.name} ${motion} trending down`} aria-pressed={activeTrend === "down"}
                        onClick={() => setTrends((t) => ({ ...t, [rk]: t[rk] === "down" ? null : "down" }))}
                        className={cn("inline-flex h-5 w-5 items-center justify-center rounded transition-colors",
                          activeTrend === "down" ? "bg-destructive/15 text-destructive" : "text-muted-foreground/45 hover:bg-muted hover:text-destructive")}>
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div> : savedTrend === "up" ? <ArrowUp className="mx-auto h-3 w-3 text-good-foreground" aria-label="Trending up" />
                      : savedTrend === "down" ? <ArrowDown className="mx-auto h-3 w-3 text-destructive" aria-label="Trending down" />
                      : null}
                  </td>
                </tr>;
              })}</tbody>
            </table> : <p className="text-[11px] text-muted-foreground">No companies selected.</p>}
            {!!excluded.length && <div className="mt-2 border-t border-border pt-2">
              <p className="mb-1 text-[10px] font-medium text-muted-foreground">Hidden companies</p>
              {excluded.map((company) => <label key={rowKey(company.key, company.motion)} className="flex min-w-0 cursor-pointer items-center gap-1 py-1 text-[11px] text-muted-foreground">
                <Checkbox className="h-3 w-3 shrink-0" checked={false} disabled={saving}
                  aria-label={`Show ${company.name} in ${motion} dollar trending`}
                  onCheckedChange={(v) => setDraftHidden((h) => toggleFinancialCompany(h, company, v === true))} />
                <span className="min-w-0 truncate" title={company.name}>{company.name}</span>
              </label>)}
            </div>}
          </div>
        ))}
      </div>}
    <div className="mt-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1 pt-2.5">
      {editing ? <>
        <Button size="sm" className="h-7 px-2 text-xs" disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save</Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
        {q.data?.updatedBy && <p className="text-right text-[11px] text-muted-foreground">Last updated by {canonicalOwnerName(q.data.updatedBy)}{q.data.updatedAt ? ` · ${q.data.updatedAt.slice(0, 10)}` : ""}</p>}
      </> : <>
        <Tooltip><TooltipTrigger asChild>
        <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label="Edit dollar trending"
          disabled={q.isPending || q.isError || !!q.data?.error || !companies.length} onClick={edit}><Pencil className="h-3 w-3" /></Button>
        </TooltipTrigger><TooltipContent>Edit dollar trending</TooltipContent></Tooltip>
      </>}
    </div>
  </div>;
}