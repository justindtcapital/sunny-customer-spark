import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { PortcoKpis as Kpis } from "@/lib/portco-dashboard";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

const LABEL = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <p className={LABEL}>{label}</p>
      <p className="mt-0.5 text-xl font-semibold leading-tight tabular-nums text-foreground">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** Coverage for the companies currently in view (or the one selected): conviction rate, workstream counts, white space. */
export function PortcoKpis({ kpis, single, loading, onSelectCompany }: {
  kpis: Kpis;
  /** One company is selected: cohort rates don't apply. */
  single: boolean;
  loading: boolean;
  onSelectCompany: (key: string) => void;
}) {
  const [showWhiteSpace, setShowWhiteSpace] = useState(false);
  if (loading) return <p className="border-b border-border pb-3 text-xs text-muted-foreground">Loading workstreams…</p>;
  const seg = kpis.activeBySegment;
  const mix = [`GTM ${seg.GTM}`, `BD ${seg.BD}`, seg.Other ? `Other ${seg.Other}` : ""].filter(Boolean).join(" · ");
  return (
    <div className="space-y-3 border-b border-border pb-3">
      <p className={LABEL}>Coverage</p>
      <div className="grid grid-cols-2 gap-3">
        {!single && (
          <div className="col-span-2">
            <Tile label="Conviction rate" value={pct(kpis.coverageRate)} sub={`${kpis.covered} of ${kpis.companies} companies with an active workstream`} />
          </div>
        )}
        <Tile label="Active workstreams" value={String(kpis.activeWorkstreams)} sub={mix} />
        <Tile label="Dell workstreams" value={String(kpis.dellWorkstreams)} sub="Sell-In or Sell-With" />
      </div>

      {!single && (
        <div>
          <button
            type="button"
            onClick={() => setShowWhiteSpace((o) => !o)}
            aria-expanded={showWhiteSpace}
            disabled={kpis.whiteSpace.length === 0}
            className="flex w-full items-center justify-between gap-2 text-left disabled:cursor-default"
          >
            <span className={`flex items-center gap-1 ${LABEL}`}>
              {showWhiteSpace ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              White space
            </span>
            <span className="text-xs text-muted-foreground">
              <b className="font-semibold tabular-nums text-foreground">{kpis.whiteSpace.length}</b> with no active workstream
            </span>
          </button>
          {showWhiteSpace && kpis.whiteSpace.length > 0 && (
            <ul className="mt-1.5 flex max-h-40 flex-wrap gap-1 overflow-y-auto">
              {kpis.whiteSpace.map((c) => (
                <li key={c.key}>
                  <button
                    type="button"
                    onClick={() => onSelectCompany(c.key)}
                    className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {c.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Open workstreams by status, with the completed count; sits below the activity numbers. */
export function WorkstreamInventory({ kpis, loading }: { kpis: Kpis; loading: boolean }) {
  if (loading) return null;
  return (
    <div className="border-t border-border pt-3">
      <p className={LABEL}>Workstream inventory</p>
      {kpis.statusCounts.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">No active workstreams.</p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {kpis.statusCounts.map(([status, n]) => (
            <li key={status} className="flex items-baseline justify-between gap-3 text-xs">
              <span className="truncate text-muted-foreground">{status}</span>
              <span className="font-semibold tabular-nums text-foreground">{n}</span>
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-3 border-t border-border pt-1 text-xs">
            <span className="text-muted-foreground">Completed</span>
            <span className="tabular-nums text-muted-foreground">{kpis.completedWorkstreams}</span>
          </li>
        </ul>
      )}
    </div>
  );
}
