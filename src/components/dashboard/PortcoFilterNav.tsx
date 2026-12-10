import { useId, useState } from "react";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { nextFacetState, type FacetState } from "@/lib/portco-dashboard";

export interface FilterGroup {
  id: string;
  label: string;
  options: { value: string; count?: number }[];
  selected: string[];
  onChange: (next: string[]) => void;
  /** Choices left out of the page. With onExclude, each box is three-way: empty, ticked, excluded (X). */
  excluded?: string[];
  onExclude?: (next: string[]) => void;
}

function Group({ group }: { group: FilterGroup }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const { selected, options } = group;
  const excluded = group.excluded ?? [];
  const summary =
    selected.length === 1 ? selected[0]
    : selected.length > 1 ? `${selected.length} selected`
    : excluded.length === 1 ? `No ${excluded[0]}`
    : excluded.length > 1 ? `${excluded.length} excluded`
    : "All";
  const stateOf = (value: string): FacetState => (excluded.includes(value) ? "excluded" : selected.includes(value) ? "on" : "off");
  const toggle = (value: string) => {
    const next = group.onExclude ? nextFacetState(stateOf(value)) : stateOf(value) === "on" ? "off" : "on";
    const without = (list: string[]) => list.filter((v) => v !== value);
    if (group.onExclude) group.onExclude(next === "excluded" ? [...without(excluded), value] : without(excluded));
    group.onChange(next === "on" ? [...without(selected), value] : without(selected));
  };
  return (
    <div className="border-b border-border last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 px-3 py-2.5 text-left hover:bg-accent/50"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        <span className="truncate text-xs font-semibold text-foreground">{group.label}</span>
        <span className={`max-w-[96px] truncate text-[11px] ${selected.length ? "font-semibold text-primary" : "text-muted-foreground"}`} title={summary}>{summary}</span>
      </button>
      <div id={bodyId} hidden={!open} className="px-3 pb-2.5">
        {options.length === 0 ? (
          <p className="py-1 text-[11px] text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <ul className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
            {options.map((o) => {
              const state = stateOf(o.value);
              return (
                <li key={o.value}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={state === "on" ? true : state === "excluded" ? "mixed" : false}
                    aria-label={state === "excluded" ? `${o.value}, excluded` : o.value}
                    title={state === "excluded" ? "Excluded — click to clear" : group.onExclude && state === "on" ? "Click again to exclude" : undefined}
                    onClick={() => toggle(o.value)}
                    className="grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-accent/50"
                  >
                    <span
                      aria-hidden
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border ${
                        state === "on" ? "border-primary bg-primary text-primary-foreground"
                        : state === "excluded" ? "border-destructive bg-destructive/10 text-destructive"
                        : "border-input"
                      }`}
                    >
                      {state === "on" && <Check className="h-3 w-3" />}
                      {state === "excluded" && <X className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <span className={`truncate ${state === "excluded" ? "text-muted-foreground line-through" : "text-foreground"}`}>{o.value}</span>
                    {o.count != null && <span className="tabular-nums text-[11px] text-muted-foreground">{o.count}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {group.onExclude && options.length > 0 && (
          <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">Click once to show only, twice to exclude.</p>
        )}
        {(selected.length > 0 || excluded.length > 0) && (
          <button type="button" onClick={() => { group.onChange([]); group.onExclude?.([]); }} className="mt-1.5 text-[11px] font-medium text-primary hover:underline">
            Show all
          </button>
        )}
      </div>
    </div>
  );
}

/** Left-hand filter list: every group starts collapsed on "All" and takes one or more choices. */
export function PortcoFilterNav({ groups, onClear, canClear }: { groups: FilterGroup[]; onClear: () => void; canClear?: boolean }) {
  const active = canClear ?? groups.some((g) => g.selected.length > 0);
  return (
    <Card className="border-border">
      <CardContent className="p-0">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
          <h2 className="font-display text-sm font-semibold text-foreground">Filter companies</h2>
          <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" disabled={!active} onClick={onClear}>
            Clear all
          </Button>
        </div>
        <nav aria-label="Company filters">
          {groups.map((g) => (
            <Group key={g.id} group={g} />
          ))}
        </nav>
      </CardContent>
    </Card>
  );
}
