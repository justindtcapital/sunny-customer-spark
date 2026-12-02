import { ArrowDownAZ, ArrowUpAZ, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { NameSort } from "@/lib/campaigns";

/**
 * Search + A–Z/Z–A controls shown above every list of names in Campaign Manager.
 * Purely presentational: the caller owns the query/sort state and filters with
 * searchPeople() + sortPeopleByName() from src/lib/campaigns.
 */
export function NameListControls({
  query,
  onQuery,
  sort,
  onSort,
  shown,
  total,
  placeholder = "Search names…",
  noun = "names",
}: {
  query: string;
  onQuery: (q: string) => void;
  sort: NameSort;
  onSort: (s: NameSort) => void;
  shown: number;
  total: number;
  placeholder?: string;
  noun?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-56 max-w-full">
        <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          aria-label={`Search ${noun}`}
          className="h-8 pl-7 pr-7 text-xs"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={placeholder}
        />
        {query && (
          <button
            type="button"
            aria-label={`Clear ${noun} search`}
            onClick={() => onQuery("")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="flex items-center gap-1" role="group" aria-label={`Sort ${noun} alphabetically`}>
        <Button
          size="sm"
          variant={sort === "az" ? "default" : "outline"}
          className="h-8 px-2 text-xs"
          aria-pressed={sort === "az"}
          title="Sort A–Z"
          onClick={() => onSort("az")}
        >
          <ArrowDownAZ className="h-3.5 w-3.5" /> A–Z
        </Button>
        <Button
          size="sm"
          variant={sort === "za" ? "default" : "outline"}
          className="h-8 px-2 text-xs"
          aria-pressed={sort === "za"}
          title="Sort Z–A"
          onClick={() => onSort("za")}
        >
          <ArrowUpAZ className="h-3.5 w-3.5" /> Z–A
        </Button>
      </div>
      <span className="text-[11px] text-muted-foreground">
        {query.trim() || shown !== total ? `${shown} of ${total} ${noun}` : `${total} ${noun}`}
      </span>
    </div>
  );
}

/** Shown when a name search matches nobody, with a one-click way back to the full list. */
export function NameListEmpty({
  query,
  onClear,
  noun = "names",
}: {
  query: string;
  onClear: () => void;
  noun?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground">
      <span>
        No {noun} match “{query.trim()}”.
      </span>
      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onClear}>
        Clear search
      </Button>
    </div>
  );
}
