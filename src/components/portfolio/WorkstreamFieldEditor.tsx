import type { WorkstreamFieldMeta } from "@/lib/asana-field-payload";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ChevronsUpDown } from "lucide-react";

const NONE = "__none__";

/** One input per field type (text, number, date, single or multiple choice). */
export function WorkstreamFieldEditor({
  meta,
  value,
  onChange,
  multiline,
  compact,
}: {
  meta: WorkstreamFieldMeta;
  value: string | string[];
  onChange: (v: string | string[]) => void;
  multiline?: boolean;
  /** Tight layout: small controls, and multiple-choice fields collapse into a dropdown showing only the current selection. */
  compact?: boolean;
}) {
  const size = compact ? "h-6 px-2 text-[10px] md:text-[10px]" : "h-7 text-[11px]";
  const itemText = compact ? "text-[10px]" : "text-[11px]";
  if (meta.type === "enum") {
    const v = typeof value === "string" && value ? value : NONE;
    return (
      <Select value={v} onValueChange={(x) => onChange(x === NONE ? "" : x)}>
        <SelectTrigger className={size}>
          <SelectValue placeholder="Not set" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE} className={`${itemText} italic`}>Not set</SelectItem>
          {(meta.options || []).map((o) => (
            <SelectItem key={o.gid} value={o.gid} className={itemText}>{o.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (meta.type === "multi_enum" && compact) {
    const sel = Array.isArray(value) ? value : [];
    const options = meta.options || [];
    const names = options.filter((o) => sel.includes(o.gid)).map((o) => o.name);
    const label = names.length === 0 ? "Not set" : names.join(", ");
    return (
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" title={label}
            className={`h-6 w-full justify-between gap-1 px-2 text-[10px] font-normal ${names.length === 0 ? "text-muted-foreground" : ""}`}>
            <span className="min-w-0 truncate">{label}</span>
            <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-56 p-1">
          <div className="max-h-64 overflow-y-auto">
            {options.map((o) => (
              <label key={o.gid} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-[10px] hover:bg-muted">
                <Checkbox
                  checked={sel.includes(o.gid)}
                  onCheckedChange={(c) => onChange(c ? [...sel, o.gid] : sel.filter((g) => g !== o.gid))}
                />
                {o.name}
              </label>
            ))}
            {options.length === 0 && <p className="px-2 py-1.5 text-[10px] italic text-muted-foreground">No choices set up</p>}
          </div>
          {sel.length > 0 && (
            <button type="button" onClick={() => onChange([])}
              className="mt-1 w-full border-t border-border px-2 pt-1.5 pb-1 text-left text-[10px] italic text-muted-foreground hover:text-foreground">
              Clear all
            </button>
          )}
        </PopoverContent>
      </Popover>
    );
  }
  if (meta.type === "multi_enum") {
    const sel = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-md border border-border p-1.5">
        {(meta.options || []).map((o) => (
          <label key={o.gid} className="flex items-center gap-1 text-[11px]">
            <Checkbox
              checked={sel.includes(o.gid)}
              onCheckedChange={(c) =>
                onChange(c ? [...sel, o.gid] : sel.filter((g) => g !== o.gid))
              }
            />
            {o.name}
          </label>
        ))}
        {(meta.options || []).length === 0 && (
          <span className="text-[11px] italic text-muted-foreground">No choices set up</span>
        )}
        {sel.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="ml-auto text-[11px] italic text-muted-foreground hover:text-foreground">Clear all</button>
        )}
      </div>
    );
  }
  const s = typeof value === "string" ? value : value.join(", ");
  if (meta.type === "number")
    return <Input inputMode="decimal" className={size} value={s} onChange={(e) => onChange(e.target.value)} />;
  if (meta.type === "date")
    return <Input type="date" className={size} value={s} onChange={(e) => onChange(e.target.value)} />;
  if (multiline)
    return <Textarea className="min-h-[56px] text-[11px]" value={s} onChange={(e) => onChange(e.target.value)} />;
  return <Input className={size} value={s} onChange={(e) => onChange(e.target.value)} />;
}
