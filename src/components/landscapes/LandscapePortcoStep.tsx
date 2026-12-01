import { Check, Loader2, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { PortcoTagPicker } from "@/components/crm/PortcoTagPicker";
import type {
  LandscapeCategoryDraft,
  LandscapePortcoOption,
  LandscapePortcoSuggestion,
} from "@/lib/event-landscape";

interface Props {
  isEvent: boolean;
  taggedPortcos: string[];
  selectedPortcos: string[];
  availablePortcos: LandscapePortcoOption[];
  portcoDetails: LandscapePortcoOption[];
  attendeeCount: number;
  loadingCtx: boolean;
  focusHint: string;
  onFocusHintChange: (v: string) => void;
  suggestions: LandscapePortcoSuggestion[];
  suggestingPortcos: boolean;
  onSuggestMorePortcos: () => void;
  onTogglePortco: (name: string, suggestedCategory?: string) => void;
  onManualAddPortcos: (addedNames: string[]) => void;
  categories: LandscapeCategoryDraft[];
  onCategoriesChange: (next: LandscapeCategoryDraft[]) => void;
  suggestingCats: boolean;
  onSuggestCategories: () => void;
  onAssignCategory: (company: string, categoryName: string) => void;
}

export function LandscapePortcoStep({
  isEvent,
  taggedPortcos,
  selectedPortcos,
  availablePortcos,
  portcoDetails,
  attendeeCount,
  loadingCtx,
  focusHint,
  onFocusHintChange,
  suggestions,
  suggestingPortcos,
  onSuggestMorePortcos,
  onTogglePortco,
  onManualAddPortcos,
  categories,
  onCategoriesChange,
  suggestingCats,
  onSuggestCategories,
  onAssignCategory,
}: Props) {
  const sourceLabel = isEvent ? "event" : "campaign";
  const taggedSet = new Set(taggedPortcos.map((p) => p.toLowerCase()));
  const selectedSet = new Set(selectedPortcos.map((p) => p.toLowerCase()));
  const metaByLower = new Map<string, LandscapePortcoOption>();
  for (const p of [...availablePortcos, ...portcoDetails]) {
    metaByLower.set(p.name.toLowerCase(), p);
  }
  const extraOptions = availablePortcos
    .map((p) => p.name)
    .filter((name) => !taggedSet.has(name.toLowerCase()));
  const addedSelected = selectedPortcos.filter((name) => !taggedSet.has(name.toLowerCase()));

  const placedLower = new Set(
    categories.flatMap((c) => c.companies.map((co) => co.trim().toLowerCase())),
  );
  const unplaced = categories.length > 0
    ? selectedPortcos.filter((co) => !placedLower.has(co.toLowerCase()))
    : [];

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs font-semibold">
            Portfolio companies included ({selectedPortcos.length})
          </Label>
          <span className="text-[11px] text-muted-foreground">
            {loadingCtx ? "Loading portfolio & attendees…" : `${attendeeCount} attendee email${attendeeCount === 1 ? "" : "s"} linked`}
          </span>
        </div>
        {selectedPortcos.length === 0 ? (
          <p className="text-xs text-muted-foreground rounded-md border border-dashed border-border p-3">
            No PortCos are tagged on this {sourceLabel} yet. Add companies below or ask V.I.C. for suggestions.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5 rounded-md border border-border bg-muted/20 p-2.5 max-h-36 overflow-y-auto">
            {selectedPortcos.map((name) => {
              const isTagged = taggedSet.has(name.toLowerCase());
              const meta = metaByLower.get(name.toLowerCase());
              return (
                <Badge key={name} variant="secondary" className="text-xs font-normal gap-1 pr-1.5">
                  <span>{name}</span>
                  {meta?.domain && <span className="text-[10px] text-muted-foreground">· {meta.domain}</span>}
                  {isTagged ? (
                    <span className="ml-0.5 rounded bg-primary/10 px-1 text-[9px] font-medium text-primary">
                      {isEvent ? "Event" : "Campaign"}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="ml-0.5 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove ${name}`}
                      onClick={() => onTogglePortco(name)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </Badge>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-2.5 rounded-md border border-border bg-muted/15 p-3">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-foreground">Want to add more portfolio companies?</p>
          <p className="text-[11px] text-muted-foreground">
            {taggedPortcos.length > 0
              ? `All ${taggedPortcos.length} ${sourceLabel}-tagged PortCo${taggedPortcos.length === 1 ? "" : "s"} are included automatically. Pick additional active PortCos or ask V.I.C. to suggest strong fits.`
              : "Pick active portfolio companies directly or ask V.I.C. to suggest strong fits."}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            value={focusHint}
            onChange={(e) => onFocusHintChange(e.target.value)}
            placeholder="Optional focus for V.I.C. (e.g. AI security, enterprise data)…"
            className="h-8 text-xs flex-1"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs shrink-0"
            disabled={suggestingPortcos || loadingCtx}
            onClick={onSuggestMorePortcos}
          >
            {suggestingPortcos ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
            {suggestingPortcos ? "Finding fits…" : suggestions.length > 0 ? "Refresh V.I.C. suggestions" : "Suggest more with V.I.C."}
          </Button>
        </div>

        <PortcoTagPicker
          value={addedSelected}
          onChange={onManualAddPortcos}
          options={extraOptions}
          placeholder={loadingCtx ? "Loading active portfolio…" : "Or search & add active PortCos manually…"}
          className="h-8 bg-background"
        />

        {suggestions.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>V.I.C. recommendations (click to include)</span>
              <span>
                {suggestions.filter((s) => selectedSet.has(s.name.toLowerCase())).length} of {suggestions.length} added
              </span>
            </div>
            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
              {suggestions.map((s) => {
                const checked = selectedSet.has(s.name.toLowerCase());
                const meta = metaByLower.get(s.name.toLowerCase());
                return (
                  <label
                    key={s.name}
                    className={`flex items-start gap-2 rounded-md border p-2 text-xs cursor-pointer transition ${
                      checked ? "border-primary/50 bg-primary/5" : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => onTogglePortco(s.name, s.suggestedCategory)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-foreground">{s.name}</span>
                        {meta?.domain && <Badge variant="outline" className="text-[10px] px-1.5 py-0">{meta.domain}</Badge>}
                        {s.suggestedCategory && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">→ {s.suggestedCategory}</Badge>
                        )}
                        {checked && <Check className="h-3 w-3 text-primary ml-auto shrink-0" />}
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-snug">{s.reason}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-md border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-foreground">Category layout (optional)</p>
            <p className="text-[11px] text-muted-foreground">
              Leave blank to let DTC Landscapes draft categories, or ask V.I.C. to group these {selectedPortcos.length} PortCos now.
            </p>
          </div>
          <div className="flex gap-1.5">
            {categories.length > 0 && (
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onCategoriesChange([])}>
                Let Landscapes draft
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={suggestingCats || selectedPortcos.length === 0}
              onClick={onSuggestCategories}
            >
              {suggestingCats ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
              {suggestingCats ? "Suggesting…" : "Suggest categories with V.I.C."}
            </Button>
          </div>
        </div>

        {unplaced.length > 0 && (
          <div className="rounded-md border border-dashed border-border bg-muted/20 p-2 space-y-1.5 text-[11px]">
            <p className="text-muted-foreground">
              Added companies not yet in a category ({unplaced.length}) — assign one or re-suggest categories:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {unplaced.map((co) => (
                <span key={co} className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5">
                  <span className="font-medium">{co}</span>
                  {categories.map((cat) => (
                    <button
                      key={cat.name}
                      type="button"
                      className="inline-flex items-center gap-0.5 rounded bg-muted px-1 py-0.5 text-[10px] hover:bg-primary/15 hover:text-primary"
                      onClick={() => onAssignCategory(co, cat.name)}
                      title={`Place ${co} in ${cat.name}`}
                    >
                      <Plus className="h-2.5 w-2.5" />
                      {cat.name}
                    </button>
                  ))}
                </span>
              ))}
            </div>
          </div>
        )}

        {categories.length > 0 && (
          <div className="space-y-2 pt-1">
            {categories.map((cat, idx) => (
              <div key={idx} className="rounded-md border border-border bg-background p-2.5 space-y-1.5">
                <div className="flex items-center gap-2">
                  <Input
                    value={cat.name}
                    onChange={(e) =>
                      onCategoriesChange(categories.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c)))
                    }
                    className="h-7 text-xs font-medium"
                  />
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    R{cat.row} C{cat.column} · span {cat.span}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                    aria-label={`Remove ${cat.name}`}
                    onClick={() => onCategoriesChange(categories.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <Input
                  value={cat.description}
                  onChange={(e) =>
                    onCategoriesChange(categories.map((c, i) => (i === idx ? { ...c, description: e.target.value } : c)))
                  }
                  placeholder="Category description"
                  className="h-7 text-xs"
                />
                <div className="flex flex-wrap gap-1">
                  {cat.companies.map((co) => (
                    <Badge key={co} variant="outline" className="text-[10px]">{co}</Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}