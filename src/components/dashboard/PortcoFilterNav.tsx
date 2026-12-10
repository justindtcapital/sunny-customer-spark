import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";

export interface FilterGroup {
  id: string;
  label: string;
  options: { value: string; count?: number }[];
  selected: string[];
  onChange: (next: string[]) => void;
}

function Group({ group }: { group: FilterGroup }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const { selected, options } = group;
  const summary = selected.length === 0 ? "All" : selected.length === 1 ? selected[0] : `${selected.length} selected`;
  const toggle = (value: string) =>
    group.onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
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
        <span className={`max-w-[96px] truncate text-[11px] ${selected.length ? "font-semibold text-primary" : "text-muted-foreground"}`}>{summary}</span>
      </button>
      <div id={bodyId} hidden={!open} className="px-3 pb-2.5">
        {options.length === 0 ? (
          <p className="py-1 text-[11px] text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <ul className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
            {options.map((o) => {
              const id = `${bodyId}-${o.value}`;
              return (
                <li key={o.value}>
                  <label htmlFor={id} className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded px-1 py-1 text-xs hover:bg-accent/50">
                    <Checkbox id={id} checked={selected.includes(o.value)} onCheckedChange={() => toggle(o.value)} className="h-3.5 w-3.5 shadow-none [&_svg]:h-3 [&_svg]:w-3" />
                    <span className="truncate text-foreground">{o.value}</span>
                    {o.count != null && <span className="tabular-nums text-[11px] text-muted-foreground">{o.count}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {selected.length > 0 && (
          <button type="button" onClick={() => group.onChange([])} className="mt-1.5 text-[11px] font-medium text-primary hover:underline">
            Show all
          </button>
        )}
      </div>
    </div>
  );
}

/** Left-hand filter list: every group starts collapsed on "All" and takes one or more choices. */
export function PortcoFilterNav({ groups, onClear }: { groups: FilterGroup[]; onClear: () => void }) {
  const active = groups.some((g) => g.selected.length > 0);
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
