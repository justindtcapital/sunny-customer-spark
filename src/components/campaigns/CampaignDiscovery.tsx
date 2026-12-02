import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Loader2, RotateCcw, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { NameListControls, NameListEmpty } from "@/components/campaigns/NameListControls";
import { PeopleTable } from "@/components/campaigns/PeopleTable";
import {
  addToDiscoverySelection,
  discoveryKeyOf,
  isAlreadyInCampaign,
  isInDiscoverySelection,
  searchPeople,
  sortPeopleByName,
  toggleDiscoverySelection,
  type CandidatePerson,
  type NameSort,
} from "@/lib/campaigns";
import { metroLabel } from "@/lib/metro-areas";
import { findProspects } from "@/utils/prospects.functions";

const JOB_LEVELS = ["C-Suite", "VP", "Director", "Manager"];

interface DiscoveryQuery {
  engine: "sumble" | "apollo";
  focus: string;
  industry: string;
  location: string;
  levels: string[];
}

const sameQuery = (a: DiscoveryQuery, b: DiscoveryQuery) =>
  a.engine === b.engine &&
  a.focus.trim() === b.focus.trim() &&
  a.industry.trim() === b.industry.trim() &&
  a.location.trim() === b.location.trim() &&
  a.levels.length === b.levels.length &&
  a.levels.every((l) => b.levels.includes(l));

export function CampaignDiscovery({
  selected,
  onSelectedChange,
  skipKeys,
  onAdd,
}: {
  selected: CandidatePerson[];
  onSelectedChange: Dispatch<SetStateAction<CandidatePerson[]>>;
  skipKeys: Set<string>;
  onAdd: (people: CandidatePerson[]) => void;
}) {
  const run = useServerFn(findProspects);
  const [engine, setEngine] = useState<"sumble" | "apollo">("sumble");
  const [focus, setFocus] = useState("");
  const [industry, setIndustry] = useState("");
  const [location, setLocation] = useState("");
  const [levels, setLevels] = useState<string[]>(["VP", "Director"]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<CandidatePerson[]>([]);
  const [activeQuery, setActiveQuery] = useState<DiscoveryQuery | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [q, setQ] = useState("");
  const [nameSort, setNameSort] = useState<NameSort>("az");

  const currentQuery: DiscoveryQuery = { engine, focus, industry, location, levels };
  const canSearch =
    engine === "sumble"
      ? Boolean(focus.trim() || industry.trim())
      : Boolean(focus.trim() || location.trim() || levels.length > 0);
  const hasFilters = Boolean(focus.trim() || industry.trim() || location.trim() || levels.length > 0);
  const filtersDirty = Boolean(activeQuery && results.length > 0 && !sameQuery(activeQuery, currentQuery));
  const shown = useMemo(
    () => sortPeopleByName(searchPeople(results, q, (p) => `${p.company} ${p.title}`), nameSort),
    [results, q, nameSort],
  );
  const alreadyIn = (p: CandidatePerson) => isAlreadyInCampaign(p, skipKeys);
  const selectable = shown.filter((p) => !alreadyIn(p));
  const allShownSelected = selectable.length > 0 && selectable.every((p) => isInDiscoverySelection(selected, p));
  const metroHints = location.split(";").map((x) => metroLabel(x)).filter(Boolean);

  const search = async (nextPage = 1, query: DiscoveryQuery = currentQuery) => {
    setBusy(true);
    try {
      const countries =
        query.engine === "apollo" && query.location.trim()
          ? query.location.split(";").map((x) => x.trim()).filter(Boolean)
          : undefined;
      const res = await run({
        data: {
          focus: query.engine === "sumble" ? query.focus : "",
          industry: query.engine === "sumble" ? query.industry : "",
          jobLevels: query.levels,
          ...(query.engine === "apollo" && query.focus.trim() ? { jobFunctions: [query.focus] } : {}),
          ...(countries?.length ? { countries } : {}),
          companyLimit: 10,
          perCompany: 3,
          ...(query.engine === "apollo" ? { page: nextPage } : {}),
        },
      });
      if (!res.found) {
        toast.error(res.error || "Search failed");
        return;
      }
      setResults(
        res.prospects.map((p): CandidatePerson => ({
          name: p.name,
          email: "",
          title: p.title,
          company: p.company,
          linkedin: p.linkedinUrl || "",
          ...(p.location ? { location: p.location } : {}),
          ...(p.industry ? { sector: p.industry } : {}),
          origin: p.apolloId ? "apollo" : "sumble",
          ...(p.apolloId ? { apolloId: p.apolloId } : {}),
        })),
      );
      setActiveQuery({ ...query, levels: [...query.levels] });
      setPage(res.page ?? 1);
      setTotalPages(res.totalPages ?? 0);
      setQ("");
      if (!res.prospects.length) toast.info("No people found. Try a broader search.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Search failed");
    } finally {
      setBusy(false);
    }
  };

  const clearFilters = () => {
    setFocus("");
    setIndustry("");
    setLocation("");
    setLevels([]);
  };

  const confirmAdd = () => {
    if (!selected.length) return;
    onAdd(selected);
    onSelectedChange([]);
    setConfirmOpen(false);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={engine === "sumble" ? "default" : "outline"} onClick={() => setEngine("sumble")}>
            Sumble (by technology)
          </Button>
          <Button type="button" size="sm" variant={engine === "apollo" ? "default" : "outline"} onClick={() => setEngine("apollo")}>
            Apollo (by role)
          </Button>
        </div>
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && canSearch) void search(1);
          }}
        >
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              aria-label={engine === "sumble" ? "Technology" : "Job function"}
              placeholder={engine === "sumble" ? "Technology, e.g. Kubernetes" : "Job function, e.g. Security"}
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
            />
            {engine === "sumble" ? (
              <Input aria-label="Industry" placeholder="Industry (optional)" value={industry} onChange={(e) => setIndustry(e.target.value)} />
            ) : (
              <div>
                <Input aria-label="Location" placeholder="Location, e.g. San Francisco" value={location} onChange={(e) => setLocation(e.target.value)} />
                {metroHints.length > 0 && (
                  <p className="mt-1 text-[11px] text-muted-foreground">Includes the whole {metroHints.join(", ")}</p>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {JOB_LEVELS.map((l) => (
                <label key={l} className="flex items-center gap-1">
                  <Checkbox
                    checked={levels.includes(l)}
                    onCheckedChange={(v) => setLevels((prev) => (v ? [...prev, l] : prev.filter((x) => x !== l)))}
                  />
                  {l}
                </label>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={busy || !canSearch}>
                {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Search className="h-4 w-4 mr-1" />}
                Search
              </Button>
              {hasFilters && (
                <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
                  <RotateCcw className="h-3.5 w-3.5 mr-1" /> Clear filters
                </Button>
              )}
            </div>
            {results.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!selectable.length}
                onClick={() =>
                  onSelectedChange((prev) =>
                    allShownSelected
                      ? prev.filter((x) => !isInDiscoverySelection(selectable, x))
                      : addToDiscoverySelection(prev, selectable),
                  )
                }
              >
                {allShownSelected ? "Unselect shown" : `Select shown (${selectable.length})`}
              </Button>
            )}
          </div>
        </form>
        <p className="text-[11px] text-muted-foreground">
          Select contacts individually across searches and pages — selecting never triggers outreach. Edit filters and search again as often as you like; your selected list stays intact. Separate multiple locations with ";".
        </p>
        {filtersDirty && (
          <p className="text-[11px] text-primary">Filters changed — click Search to refresh results. Your selected contacts stay.</p>
        )}
        {results.length > 0 && (
          <div className="space-y-2">
            <NameListControls query={q} onQuery={setQ} sort={nameSort} onSort={setNameSort} shown={shown.length} total={results.length} />
            <PeopleTable
              people={shown}
              selectable={{
                isSelected: (p) => isInDiscoverySelection(selected, p),
                isDisabled: alreadyIn,
                toggle: (p) => {
                  if (alreadyIn(p)) {
                    toast.info(`${p.name} is already on this campaign's list`);
                    return;
                  }
                  onSelectedChange((prev) => toggleDiscoverySelection(prev, p));
                },
              }}
              badge={(p) => (alreadyIn(p) ? "Already added" : p.origin)}
              emptyState={<NameListEmpty query={q} onClear={() => setQ("")} />}
            />
            {activeQuery?.engine === "apollo" && totalPages > 1 && (
              <div className="flex items-center justify-end gap-2 text-xs">
                <Button size="sm" variant="outline" disabled={busy || page <= 1} onClick={() => void search(page - 1, activeQuery)}>
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Previous
                </Button>
                <span className="text-muted-foreground">
                  Page {page} of {totalPages}
                </span>
                <Button size="sm" variant="outline" disabled={busy || page >= totalPages} onClick={() => void search(page + 1, activeQuery)}>
                  Next <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <aside aria-label="Selected contacts" className="min-w-0 rounded-md border border-border bg-muted/30 p-3 lg:sticky lg:top-4 lg:self-start">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">Selected ({selected.length})</span>
          {selected.length > 0 && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onSelectedChange([])}>
              Clear all
            </Button>
          )}
        </div>
        {selected.length === 0 ? (
          <p className="text-xs text-muted-foreground">No contacts selected yet. Select people from search results to collect them here.</p>
        ) : (
          <ul className="max-h-[360px] space-y-1 overflow-auto">
            {selected.map((p) => (
              <li key={discoveryKeyOf(p)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded bg-card px-2 py-1 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-medium">{p.name}</div>
                  <div className="truncate text-muted-foreground">{[p.title, p.company].filter(Boolean).join(" · ")}</div>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 shrink-0"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => onSelectedChange((prev) => toggleDiscoverySelection(prev, p))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button type="button" size="sm" className="mt-3 w-full" disabled={!selected.length} onClick={() => setConfirmOpen(true)}>
          Add {selected.length} to campaign list
        </Button>
      </aside>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Add {selected.length} {selected.length === 1 ? "contact" : "contacts"} to this campaign?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They'll join the campaign list for review. Nothing is sent — no emails or outreach happen until you send from the Message step.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {selected.length > 0 && (
            <ul className="max-h-48 space-y-1 overflow-auto rounded-md border border-border bg-muted/20 p-2 text-xs">
              {selected.map((p) => (
                <li key={discoveryKeyOf(p)} className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-center gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="truncate text-right text-muted-foreground">{[p.title, p.company].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmAdd}>
              Confirm &amp; add {selected.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}