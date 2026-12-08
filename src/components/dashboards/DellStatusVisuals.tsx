// Shared status visuals (colours, ring logo, status board, progress track) used by the Dell Leverage
// Dashboard and by external dashboards. Presentation only: no data reads and no team-only imports,
// so an outside viewer's page can use them without pulling in internal editors.
import { PortcoLogo } from "@/components/portfolio/PortcoLogo";
import { PIPELINE_STAGES, trackIndex, type BoardCompany, type DellMotion, type DellStage } from "@/lib/dell-leverage";
import { cn } from "@/lib/utils";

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
export const TRACK_LABELS = ["Interested", "Working", "Stalled", "Progressing", "Existing"];

/** Ring colour for a company circle: one motion's colour, or split when it holds both. */
const motionRing = (motions: DellMotion[]) => motions.length > 1
  ? `linear-gradient(90deg, ${MOTION_COLOR["Sell-In"]} 50%, ${MOTION_COLOR["Sell-With"]} 50%)`
  : MOTION_COLOR[motions[0] ?? "Sell-In"];

/** Round company logo with its motion ring (split ring = both motions). */
export function RingLogo({ company, website, motions, size = "md", count }: { company: string; website?: string; motions: DellMotion[]; size?: "sm" | "md" | "lg"; count?: number }) {
  return <span className="relative inline-flex shrink-0 rounded-full p-[2px]" style={{ background: motionRing(motions) }}>
    <span className="block rounded-full bg-card p-px"><PortcoLogo name={company} website={website} size={size} fill /></span>
    {!!count && count > 1 && <span className="absolute -right-1.5 -top-1 rounded-full bg-foreground px-1 text-[9px] font-semibold leading-4 text-background">{count}</span>}
  </span>;
}

export type StatusBoardColumn = { stage: DellStage; companies: BoardCompany[]; workstreams: number };

/** One full-width column per status, each a same-height tile over its company logos. Clicking narrows the list below. */
export function StatusBoard({ board, websites, stage, company, onStage, onCompany, subOf }: {
  board: StatusBoardColumn[]; websites: Record<string, string>; stage: DellStage | null; company: string | null;
  onStage: (s: DellStage) => void; onCompany: (c: string) => void; subOf?: (s: DellStage) => string | undefined;
}) {
  return <div className="grid min-w-[56rem] gap-3" style={{ gridTemplateColumns: `repeat(${board.length}, minmax(0, 1fr))` }}>
    {board.map((col) => {
      const on = stage === col.stage;
      const sub = subOf?.(col.stage);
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

/** Gantt-style track: five steps from Interested to Existing, filled in the current status's colour up to where this motion stands. */
export function StageTrack({ motion, stage, statuses }: { motion: DellMotion; stage: DellStage; statuses: string[] }) {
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
