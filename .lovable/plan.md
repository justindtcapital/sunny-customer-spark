# Dell Leverage: quarterly summary, cleaner workstream list

## 1. Remove the bottom sections
Delete from the Dell Leverage page: "Movement since last QBR", "Live with Dell — Sell-With", "Sell-In account health", "Dell products aligned" and "Dell stakeholders". The workstream list becomes the last thing on the page.

## 2. New quarterly summary, right above the workstream list
Two boxes side by side (stacked on narrow screens):

```text
+------------------------------------+------------------------------------+
| LAST QUARTER  (e.g. Q3 FY27)        | NEXT QUARTER  (e.g. Q4 FY27)        |
|  Positive                           |  Things to watch                    |
|   • New contracts / deployments     |   • Contract renewal dates          |
|   • Growth                          |   • Important pilots                |
|  Concerning                         |   • Key decisions / milestones      |
|   • Stalls, slips, losses           |  Concerning                         |
|                                     |   • Risks coming up                 |
|  [Edit] [Draft with V.I.C.]         |  [Edit] [Draft with V.I.C.]         |
+------------------------------------+------------------------------------+
```

- Each box has two short bullet lists: Positive and Concerning (left), Things to watch and Concerning (right).
- You type bullets yourself; "Draft with V.I.C." suggests bullets from the last quarter's workstream status changes, new and completed workstreams, and Dell-facing notes and asks. Suggestions appear marked "not saved" and you edit/keep/drop them; nothing is saved until you click Save, and V.I.C. runs only when clicked.
- A quarter picker in the header lets you look back at earlier quarters' saved summaries. Quarters follow calendar quarters by default.
- Text passes the same Dell-safe cleanup as notes (no internal terms), since this page is shareable with Dell.

## 3. Easier-to-read "Current state & next steps" and "Asks"
- Show notes as tight bullets (first line bold-ish as a headline, rest muted), clamped to ~3 lines with "More" to expand.
- Asks as compact bullets, same clamp.
- Stakeholders: first name + last name only as small chips; title moves into the hover tooltip instead of printed inline. Show up to 3 then "+N".

## 4. DTC status under each engagement
Under the workstream name and target line, add a line: "DTC: Stalled" / "Port Dev: Progressing" / "Early Conversations" etc., as a small colored text pill, using the workstream's existing status.

Note: until now the page deliberately kept DTC's internal status off it so it's safe to show Dell. Adding this means Dell will see DTC status labels if you share the page. I'll update that rule accordingly.

## Technical details
- Remove Movement/outcomes/products/stakeholder-map blocks and now-unused helpers' imports in `DellLeverageDashboard.tsx`; server fetch of the Change Log stays (used by V.I.C. drafting).
- New Lovable Cloud table `dell_quarter_summaries` (quarter key e.g. `2026-Q3`, kind `past|next`, `positive text[]`, `concerning text[]`, `watch text[]`, updated_by, updated_at; unique on quarter+kind). RLS: team members read/write; grants per public-schema-grants.
- Server fns: `fetchDellQuarterSummaryFn`, `saveDellQuarterSummaryFn`, `draftDellQuarterSummaryFn` (Lovable AI Gateway via existing V.I.C. provider; reuses `movementInWindow` + `sanitizeDellNote`).
- Pure helpers in `src/lib/dell-leverage.ts`: `quarterOf(date)`, `quarterRange(key)`, `prevQuarter/nextQuarter`, `shortPersonName`; tests for quarter math and sanitizing.
- Add `dtcStatus` (work stream status) to `DellRow` via `fetchDellLeverageFn`; update dashboards AGENTS.md rule.
