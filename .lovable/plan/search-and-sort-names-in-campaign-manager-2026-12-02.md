# Search and sort names in Campaign Manager

Admin request from julia.beech@dell.com (2026-12-01, medium priority, small effort): search and sort the list of names in Campaign Manager.

## What to build

One shared search box and A–Z / Z–A name-sort control, placed directly above every list of names in Campaign Manager, backed by one pure helper so all lists behave identically.

Behaviour required by the request:

- Search filters the full list by partial, case-insensitive name matches.
- A–Z and Z–A alphabetical sorting.
- Search and sort combine: the visible list is the searched set, then sorted.
- Clearing the search restores the full list.
- A clear empty state when nothing matches, with a one-click way to clear the search.
- Existing list actions and selection behaviour are unchanged.

## Where it appears

Campaign Manager shows names in six places; all six get the same controls so "find a person" works wherever you are looking at names:

1. Confirm step — the list of names you are about to add to the campaign (currently has a "Refine…" box, no sorting).
2. Campaign overview — the "In this campaign" table (currently has a search box, no sorting).
3. Build step — people returned by Sumble/Apollo search, and the CSV upload preview.
4. Message step — the per-person drafts list.
5. Send step — the person/status table.
6. Results step — the per-person result rows (combined with the existing "Only unmarked" switch).

## How

- **Pure helper** in `src/lib/campaigns.ts`: a `NameSort` type (`"az" | "za"`) plus `searchPeople(people, query, extraFields?)` and `sortPeopleByName(people, sort)`. Matching is lowercase substring on the name; lists that already search title/company/email keep that by passing extra fields, so nothing gets narrower. Sorting uses a case-insensitive comparison with blank names last, and never mutates the input array.
- **Shared control** `src/components/campaigns/NameListControls.tsx`: search input with icon, A–Z / Z–A toggle (pressed state announced to screen readers), a "12 of 40 names" count, and a Clear button that appears only when a search is active. Wraps on narrow screens.
- **Shared empty state**: a "No names match …" row with a Clear search action, used by the table and the draft/result lists.
- **Wiring**: each of the six lists keeps its own `query`/`sort` state in `src/routes/campaigns.tsx` (and `CampaignResults.tsx`), computes the visible rows with the helper inside `useMemo`, and passes them to the existing table/list components. `PeopleTable` gains an optional empty-state message so it can say "no names match" instead of "No people.".
- **Actions and selection stay as they are**: selection is keyed by each person's `personKey`, so filtering or reordering never changes who is selected. Bulk actions ("Add all", "Confirm list", "Personalize for N people", send/follow-up checkboxes) keep operating on the full list, not just the filtered view — exactly as today.
- **Pagination**: none exists today (lists are scroll boxes), so sorting applies to the whole list. The helper sorts before any slicing, so a future page split stays correct.

## Tests

New `scripts/campaign-name-list.test.ts` next to the existing campaign tests, asserting concrete values:

- `"ada"` matches `Ada Lovelace` and `RAda`; a cleared query returns every name.
- A–Z and Z–A order a mixed-case list correctly, with a blank name last.
- Search and sort combine (filtered set comes out sorted).
- Sorting does not mutate the array it is given.

Then run the campaign test files and check the live page with Playwright: search narrows the list, sorting flips it, clearing restores it, the empty state appears, and selecting/deselecting plus "Confirm list" still work.

## Risks

- **Row identity**: `PeopleTable` keys rows by `personKey` plus index; reordering would remount rows and drop focus. Switch the key to `personKey` alone (keys are already deduped upstream).
- **Accidental filtering of actions**: keeping bulk actions on the full list is deliberate; if a filtered view should instead limit what "Add all" adds, that is a behaviour change and I will not make it silently.
- **Performance**: filtering/sorting runs in memory over a few hundred names on each keystroke — fine, and memoized so unrelated typing (e.g. template edits) does not redo it.
- No backend, database, or Sheets changes; nothing is written or re-tagged.

## Notes

- One line added to `src/components/campaigns/AGENTS.md` recording that name lists use the shared search/sort helper, so future campaign lists reuse it instead of re-inventing a filter.
- Scope is the Campaign Manager page only; other pages' people lists are untouched.
