import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { parseRevenue, revenueYears, type FinancialCompany } from "@/lib/dell-financial";
import { DELL_MOTIONS } from "@/lib/dell-leverage";
import { fetchDellRevenuesFn, saveDellRevenuesFn } from "@/utils/dell-leverage.functions";

const amount = (value: number | null) => value === null ? "" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const cellKey = (companyKey: string, year: number, motion: string) => `${companyKey}:${year}:${motion}`;

export function DellFinancialReview({ companies }: { companies: FinancialCompany[] }) {
  const years = useMemo(() => revenueYears(), []);
  const fetchFn = useServerFn(fetchDellRevenuesFn);
  const saveFn = useServerFn(saveDellRevenuesFn);
  const qc = useQueryClient();
  const queryKey = ["dell-financial-review", years.current];
  const q = useQuery({ queryKey, queryFn: () => fetchFn({ data: { year: years.current } }), staleTime: 60_000 });
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [baseline, setBaseline] = useState<Record<string, number | null>>({});
  const [saving, setSaving] = useState(false);
  const saved = useMemo(() => new Map((q.data?.entries || []).map((r) => [cellKey(r.companyKey, r.year, r.motion), r.revenue])), [q.data]);

  const edit = () => {
    const next: Record<string, string> = {};
    const original: Record<string, number | null> = {};
    for (const company of companies) for (const year of [years.previous, years.current]) {
      const key = cellKey(company.key, year, company.motion);
      const value = saved.get(key) ?? null;
      next[key] = value === null ? "" : String(value);
      original[key] = value;
    }
    setValues(next); setBaseline(original); setEditing(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      const entries = companies.flatMap((company) => [years.previous, years.current].flatMap((year) => {
        const key = cellKey(company.key, year, company.motion);
        const revenue = parseRevenue(values[key] || "");
        return revenue === baseline[key] ? [] : [{ companyKey: company.key, motion: company.motion, year, revenue }];
      }));
      if (entries.length) {
        const result = await saveFn({ data: { entries } });
        if (!result.ok) throw new Error(result.error);
        await qc.invalidateQueries({ queryKey });
      }
      setEditing(false);
      toast.success("Financial review saved");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Revenue couldn't be saved."); }
    finally { setSaving(false); }
  };

  return <div className="flex min-w-0 flex-col rounded-lg border border-border bg-card/60 p-3">
    <h3 className="border-b border-border pb-2.5 font-display text-sm font-semibold text-foreground">Financial review</h3>
    {q.isPending ? <p className="mt-3 text-xs text-muted-foreground">Loading revenue…</p>
      : q.isError || q.data?.error ? <p className="mt-3 text-xs text-muted-foreground">Financial review is unavailable.</p>
      : <div className="mt-3">
        <table className="w-full table-fixed text-xs">
          <colgroup><col className="w-[38%]" /><col className="w-[31%]" /><col className="w-[31%]" /></colgroup>
          <thead><tr className="border-b border-border text-muted-foreground">
            <th className="pb-2 pr-2 text-left font-medium">Company</th>
            <th className="pb-2 px-1 text-right font-medium">CY {String(years.previous).slice(-2)}<span className="block text-[10px] font-normal">Revenue</span></th>
            <th className="pb-2 pl-1 text-right font-medium">CY {String(years.current).slice(-2)} YTD<span className="block text-[10px] font-normal">Revenue</span></th>
          </tr></thead>
          <tbody>{DELL_MOTIONS.map((motion) => <RevenueGroup key={motion} title={motion === "Sell-In" ? "Sell-To (Sell-In)" : "Sell-With"}>
          {companies.filter((c) => c.motion === motion).map((company) => <tr key={`${company.key}:${motion}`} className="border-b border-border/60 last:border-0">
            <td className="break-words py-2 pr-2 align-top text-foreground">{company.name}</td>
            {[years.previous, years.current].map((year) => {
              const key = cellKey(company.key, year, company.motion);
              return <td key={year} className="px-1 py-2 text-right align-top tabular-nums text-foreground last:pr-0">
                {editing ? <Input aria-label={`${company.name} ${motion} CY ${year} revenue`} inputMode="decimal" value={values[key] || ""}
                  onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} disabled={saving}
                  className="h-7 min-w-0 px-1 text-right text-xs" />
                  : <span className="break-all">{amount(saved.get(key) ?? null)}</span>}
              </td>;
            })}
          </tr>)}
          </RevenueGroup>)}</tbody>
        </table>
        {!companies.length && <p className="mt-3 text-xs text-muted-foreground">No companies in Existing.</p>}
      </div>}
    <div className="mt-auto flex justify-end gap-1 pt-3">
      {editing ? <>
        <Button size="sm" className="h-7 px-2 text-xs" disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save</Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
      </> : <Tooltip><TooltipTrigger asChild>
        <Button size="icon" variant="ghost" className="h-6 w-6 text-muted-foreground/60 hover:text-foreground" aria-label="Edit financial review"
          disabled={q.isPending || q.isError || !!q.data?.error || !companies.length} onClick={edit}><Pencil className="h-3 w-3" /></Button>
      </TooltipTrigger><TooltipContent>Edit financial review</TooltipContent></Tooltip>}
    </div>
  </div>;
}

function RevenueGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return <><tr><th colSpan={3} className="bg-muted/40 px-1 py-1.5 text-left text-[10px] font-semibold text-muted-foreground">{title}</th></tr>{children}</>;
}