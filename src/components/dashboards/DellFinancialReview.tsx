import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatCompactRevenue, formatEditableRevenue, formatExactRevenue, parseRevenue, revenueYears,
  type FinancialCompany, type RevenueTrend,
} from "@/lib/dell-financial";
import { DELL_MOTIONS, type DellMotion } from "@/lib/dell-leverage";
import { cn } from "@/lib/utils";
import { fetchDellRevenuesFn, saveDellRevenuesFn } from "@/utils/dell-leverage.functions";

const cellKey = (companyKey: string, year: number, motion: string) => `${companyKey}:${year}:${motion}`;
const rowKey = (companyKey: string, motion: string) => `${companyKey}:${motion}`;

export function DellFinancialReview({ companies }: { companies: FinancialCompany[] }) {
  const years = useMemo(() => revenueYears(), []);
  const orderedYears = useMemo(() => [years.current, years.previous] as const, [years]);
  const fetchFn = useServerFn(fetchDellRevenuesFn);
  const saveFn = useServerFn(saveDellRevenuesFn);
  const qc = useQueryClient();
  const queryKey = ["dell-financial-review", years.current];
  const q = useQuery({ queryKey, queryFn: () => fetchFn({ data: { year: years.current } }), staleTime: 60_000 });
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [baseline, setBaseline] = useState<Record<string, number | null>>({});
  const [trends, setTrends] = useState<Record<string, RevenueTrend>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [noteBaseline, setNoteBaseline] = useState<Record<string, { trend: RevenueTrend; comment: string }>>({});
  const [saving, setSaving] = useState(false);
  const saved = useMemo(() => new Map((q.data?.entries || []).map((r) => [cellKey(r.companyKey, r.year, r.motion), r.revenue])), [q.data]);
  const savedNotes = useMemo(() => new Map((q.data?.notes || []).map((r) => [rowKey(r.companyKey, r.motion), { trend: r.trend, comment: r.comment }])), [q.data]);

  const edit = () => {
    const next: Record<string, string> = {};
    const original: Record<string, number | null> = {};
    const nextTrends: Record<string, RevenueTrend> = {};
    const nextComments: Record<string, string> = {};
    const origNotes: Record<string, { trend: RevenueTrend; comment: string }> = {};
    for (const company of companies) {
      for (const year of orderedYears) {
        const key = cellKey(company.key, year, company.motion);
        const value = saved.get(key) ?? null;
        next[key] = formatEditableRevenue(value);
        original[key] = value;
      }
      const rk = rowKey(company.key, company.motion);
      const note = savedNotes.get(rk) ?? { trend: null, comment: "" };
      nextTrends[rk] = note.trend;
      nextComments[rk] = note.comment;
      origNotes[rk] = note;
    }
    setValues(next); setBaseline(original);
    setTrends(nextTrends); setComments(nextComments); setNoteBaseline(origNotes);
    setEditing(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      const entries = companies.flatMap((company) => orderedYears.flatMap((year) => {
        const key = cellKey(company.key, year, company.motion);
        const revenue = parseRevenue(values[key] || "");
        return revenue === baseline[key] ? [] : [{ companyKey: company.key, motion: company.motion, year, revenue }];
      }));
      const notes = companies.flatMap((company) => {
        const rk = rowKey(company.key, company.motion);
        const trend = trends[rk] ?? null;
        const comment = (comments[rk] || "").trim();
        const prev = noteBaseline[rk] ?? { trend: null, comment: "" };
        return trend === prev.trend && comment === prev.comment
          ? []
          : [{ companyKey: company.key, motion: company.motion, year: years.current, trend, comment }];
      });
      if (entries.length || notes.length) {
        const result = await saveFn({ data: { entries, notes } });
        if (!result.ok) throw new Error(result.error);
        await qc.invalidateQueries({ queryKey });
      }
      setEditing(false);
      toast.success("Dollar trending saved");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Dollar trending couldn't be saved."); }
    finally { setSaving(false); }
  };

  const groups = useMemo(() => DELL_MOTIONS
    .map((motion) => ({ motion, list: companies.filter((c) => c.motion === motion) }))
    .filter((g) => g.list.length > 0), [companies]);

  return <div className="flex min-w-0 flex-col rounded-lg border border-border bg-card/60 p-3">
    <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
      <h3 className="font-display text-sm font-semibold text-foreground">Dollar trending</h3>
    </div>
    {q.isPending ? <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
      : q.isError || q.data?.error ? <p className="mt-3 text-xs text-muted-foreground">Dollar trending is unavailable.</p>
      : <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[330px] table-fixed text-[11px] leading-tight">
          <colgroup><col className="w-[25%]" /><col className="w-[16%]" /><col className="w-[16%]" /><col className="w-[43%]" /></colgroup>
          <thead><tr className="border-b border-border text-[10px] text-muted-foreground">
            <th className="pb-1.5 pr-1.5 text-left font-medium">Company</th>
            <th className="pb-1.5 px-1.5 text-right font-medium tabular-nums">{years.current}</th>
            <th className="pb-1.5 px-1.5 text-right font-medium tabular-nums">{years.previous}</th>
            <th className="pb-1.5 pl-2 text-left font-medium">Comment</th>
          </tr></thead>
          <tbody>{groups.map(({ motion, list }) => <RevenueGroup key={motion} motion={motion}>
            {list.map((company) => {
              const rk = rowKey(company.key, company.motion);
              const note = savedNotes.get(rk) ?? { trend: null, comment: "" };
              const activeTrend = trends[rk] ?? null;
              return <tr key={rk} className="border-b border-border/50 last:border-0">
                <td className={cn("truncate pr-1.5 align-middle font-medium text-foreground", editing ? "py-1" : "py-1")} title={company.name}>{company.name}</td>
                {orderedYears.map((year, idx) => {
                  const key = cellKey(company.key, year, company.motion);
                  const val = saved.get(key) ?? null;
                  return <td key={year} className={cn("px-1.5 py-1 text-right align-middle tabular-nums whitespace-nowrap", idx === 0 ? "text-foreground" : "text-muted-foreground")}>
                    {editing ? <Input aria-label={`${company.name} ${motion} ${year} dollars`} value={values[key] || ""} placeholder="—"
                      onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} disabled={saving}
                      className="h-6 min-w-0 px-1 text-right text-[11px] tabular-nums" />
                      : <span title={formatExactRevenue(val) || undefined}>{formatCompactRevenue(val)}</span>}
                  </td>;
                })}
                <td className="py-1 pl-2 align-middle">
                  {editing ? <div className="flex items-center gap-0.5">
                    <button type="button" disabled={saving} aria-label={`${company.name} ${motion} trending up`} aria-pressed={activeTrend === "up"}
                      onClick={() => setTrends((t) => ({ ...t, [rk]: t[rk] === "up" ? null : "up" }))}
                      className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors",
                        activeTrend === "up" ? "bg-good text-good-foreground" : "text-muted-foreground/45 hover:bg-muted hover:text-good-foreground")}>
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button type="button" disabled={saving} aria-label={`${company.name} ${motion} trending down`} aria-pressed={activeTrend === "down"}
                      onClick={() => setTrends((t) => ({ ...t, [rk]: t[rk] === "down" ? null : "down" }))}
                      className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors",
                        activeTrend === "down" ? "bg-destructive/15 text-destructive" : "text-muted-foreground/45 hover:bg-muted hover:text-destructive")}>
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <Input aria-label={`${company.name} ${motion} comment`} value={comments[rk] || ""} placeholder="Comment"
                      onChange={(e) => setComments((c) => ({ ...c, [rk]: e.target.value }))} disabled={saving}
                      className="ml-0.5 h-6 min-w-0 flex-1 px-1.5 text-[11px]" />
                  </div> : (note.trend || note.comment) ? <div className="flex items-start gap-1">
                    {note.trend === "up" && <ArrowUp className="mt-0.5 h-3 w-3 shrink-0 text-good-foreground" aria-label="Trending up" />}
                    {note.trend === "down" && <ArrowDown className="mt-0.5 h-3 w-3 shrink-0 text-destructive" aria-label="Trending down" />}
                    {note.comment && <span className="min-w-0 flex-1 break-words text-foreground">{note.comment}</span>}
                  </div> : null}
                </td>
              </tr>;
            })}
          </RevenueGroup>)}</tbody>
        </table>
        {!companies.length && <p className="mt-3 text-xs text-muted-foreground">No companies in Existing.</p>}
      </div>}
    <div className="mt-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1 pt-2.5">
      {editing ? <>
        <Button size="sm" className="h-7 px-2 text-xs" disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save</Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
      </> : <>
        {q.data?.updatedBy && <p className="text-right text-[11px] text-muted-foreground">Updated by {q.data.updatedBy}{q.data.updatedAt ? ` · ${q.data.updatedAt.slice(0, 10)}` : ""}</p>}
        <Tooltip><TooltipTrigger asChild>
        <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label="Edit dollar trending"
          disabled={q.isPending || q.isError || !!q.data?.error || !companies.length} onClick={edit}><Pencil className="h-3 w-3" /></Button>
        </TooltipTrigger><TooltipContent>Edit dollar trending</TooltipContent></Tooltip>
      </>}
    </div>
  </div>;
}

function RevenueGroup({ motion, children }: { motion: DellMotion; children: React.ReactNode }) {
  return <>
    <tr><th colSpan={4} className="bg-muted/40 px-1 py-1 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("h-1.5 w-1.5 rounded-full", motion === "Sell-In" ? "bg-[var(--motion-sell-in)]" : "bg-[var(--motion-sell-with)]")} />
        {motion}
      </span>
    </th></tr>
    {children}
  </>;
}