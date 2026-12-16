# Short tagline and long description for every PortCo

## What you will get

- Two new fields on every portfolio company: **Short tagline** (one line) and **Description** (a longer paragraph).
- Both shown at the very top of the company detail pane on the PortCo page, tagline first, description beneath it.
- The long description takes the place of the paragraph of company text shown there today; that old paragraph is removed, not shown alongside.
- A single pencil beside them opens both for editing in place, with Save and Cancel. This is the only place they can be edited.
- Your pasted list loaded into both fields for every company, replacing all prior descriptions.
- Landscapes and the PortCo bullets added to emails read from these two fields and nothing else.

```text
+--------------------------------------------------------------+
| Akka                                          [Action w/ VIC] |
| Short tagline goes here on one line.                    [✎]  |
| Longer description paragraph sits underneath and wraps        |
| across the pane.                                              |
+--------------------------------------------------------------+
| Company info ...                                              |
```

## What I need from you

- Paste the edited list (or attach the file) once the plan is approved. Company name, short tagline and long description per company is all I need.
- Any company in your list that I cannot match to exactly one PortCo by name will be shown to you to confirm rather than guessed. Companies missing from your list will be left blank and listed for you.

## Where each field is used

| Place | Uses |
|---|---|
| PortCo detail pane (top) | Tagline and description |
| PortCo cards and table | Tagline |
| Email PortCo bullets (Action with V.I.C., campaigns) | Tagline, exactly as written, with name and website |
| Landscapes sync ("Public Tagline") | Tagline, with the description sent alongside |
| Event landscapes and V.I.C. company lookups | Description (tagline when the description is blank) |

Nothing is written by AI. A blank field stays blank and shows "No tagline yet".

## Steps

1. Back up the Portfolio Companies tab and the Drive PortCo List.
2. Add "Short Tagline" and "Long Description" columns to the Portfolio Companies sheet.
3. Load your list into the two columns, matching by exact company name, and report anything unmatched.
4. Clear the old Summary values in the CRM sheet (kept in the backup).
5. Add the tagline and description block with its pencil at the top of the detail pane.
6. Remove the Description box from the Edit company window and the AI-filled Summary box from Add company, so the pencil is the only editor.
7. Switch email bullets and Landscapes to read the new fields from the CRM.
8. Check on the PortCo page signed in as you: edit, save, reload, and confirm an email bullet and the Landscapes preview show the same wording.

## Change to an earlier rule

Today, email bullets are read from the Drive "PortCo List" sheet, using the first sentence of its Summary. Under this plan the CRM becomes the single source. The Drive PortCo List keeps receiving a copy of the tagline whenever you save, so it stays current, but nothing reads from it any more. Say so if you would rather stop updating the Drive list entirely.

## Technical details

- Storage: two new columns on the Portfolio Companies tab, read into `PortfolioCompany` as `tagline` and `description`; the legacy `summary` column is cleared, not deleted.
- Save: new server function writing only the two cells, resolved by URID with a fresh read and a conflict check, logged in the change log; then `mirrorPortco` copies the tagline to the Drive list's Summary column.
- `src/lib/portco-list.ts`: `PortcoListEntry` built from CRM companies instead of the Drive CSV; `firstSentence` no longer applied.
- `src/utils/actions.functions.ts`, `AppendPortcoListButton`, `action-drafting.ts`: source swapped to the CRM list.
- `src/lib/landscapes-payload.ts`: `summary` = tagline, new `description` field, `summary_source` reduced to `crm` / `none`; test updated.
- `event-landscape.server.ts`, `vic-ai.server.ts`, `PortfolioCard`, `PortcoTableView`, portfolio search: read the new fields.
- `EditPortfolioCompanyDialog`, `AddPortfolioCompanyDialog`, V.I.C. domain-edit proposals: description input removed so no other path writes these fields.
- Tests: tagline used verbatim in email bullets; blank tagline yields name and website only; Landscapes payload carries both fields.
- AGENTS.md rules for PortCo bullets and the Drive mirror updated; memory rule for PortCo synchronization updated.
