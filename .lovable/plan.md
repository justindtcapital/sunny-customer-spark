# Show Relationship Owner when adding campaign contacts

Request from Julia Beech (2026-12-10): when adding people to a campaign, show who owns each contact's relationship before they are added.

## What changes for the team

On the Campaigns "Build list" / "Add more people" screen, the contact lists gain a **Relationship Owner** column, placed between Company and Email.

- It shows the contact's existing relationship owner by full name (Chris Falloon, Julia Beech, Shane Earley, Chris Hillock), never an email address or surname.
- It shows **Unassigned** (muted) when the contact has no owner.
- The column appears in the three lists that show people already in Venture Pulse:
  1. Network & Prospecting picker
  2. Portfolio companies picker
  3. The staged "ready to add" list that follows, so the owner is still visible at the final confirm step
- Brand-new people in the staged list (from discovery or an uploaded file) show a dash, since they have no owner yet. The discovery search results and upload preview keep their current columns, because nobody in them has an owner.

Nothing else changes: ticking people, "Add selected", "Select all shown", the tier/domain/market/seniority/company filters, name search, A–Z sorting and what gets saved to the campaign all work as today.

## Approach

1. Carry the owner with each person in the list. Network contacts and Prospecting people both already hold a relationship owner; the lists simply don't pass it to the table today.
2. Add the column to the shared people table as an opt-in, so only the three lists above show it.
3. Display names through the existing team-name rule so any stored email or alias appears as the person's full name.

## Affected areas

- Campaigns → Build list / Add more people (Network & Prospecting, Portfolio companies, staged list)
- No change to stored data, campaign membership, sending, results or any other page

## Risks

- Width: one more column on an already wide table. On narrow windows the table scrolls sideways as it does today; the owner cell will not wrap.
- An owner value that is not a recognised teammate (an old or mistyped name) is shown exactly as stored rather than hidden, so it can be spotted and corrected.
- People with several owners recorded in one field show the value as stored.

## Technical details

- `src/lib/campaigns.ts`: add optional `owner?: string` to `CandidatePerson` (display-only); add a small pure helper `relationshipOwnerLabel(owner)` returning the `canonicalOwnerName` result or "Unassigned", with a unit test.
- `src/components/campaigns/NetworkAudience.tsx`, `PortcoAudience.tsx`: set `owner: c.prime` / `t.prime` when building candidates.
- `src/routes/campaigns.tsx`: set `owner` in the event/label people builders that feed staging; pass the new flag to the staged `PeopleTable`.
- `src/components/campaigns/PeopleTable.tsx`: new `showOwner` prop; header "Relationship Owner", cell `whitespace-nowrap`; empty-row `colSpan` adjusted.
- `src/utils/campaigns.functions.ts`: the candidate schema drops unknown keys, so `owner` is never written; no server change needed. Staging must not copy `owner` into any saved row.

## Optional ideas (not included unless you ask)

- A filter or sort by Relationship Owner in the Network & Prospecting picker.
- A "mine only" quick toggle.
