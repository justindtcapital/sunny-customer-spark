# Roadmap
- [x] Partners: match My Actions priority/status rows and one-click completion with Undo for tracked items, optional notes and next follow-ups; 36 tests and signed-in desktop/phone checks passed; live completion writes blocked to protect existing records.
- [x] Partners: Workstreams & actions combines partner/contact-linked workstreams, existing team follow-ups and informational tagged next steps with inline Action now; stable context and shared completion preserved; 25 tests plus signed-in Redesign Group/Trace3/WWT and phone checks passed without sending or completing live records.
- [x] Partners: PortCo Connections includes Redesign Group’s six companies with evidence labels, earliest/latest dates and source links; Activity counts share record membership; 17 tests and signed-in desktop/mobile verified.
- [x] Partners: combined notes/emails as Activity; added read-only PortCo introductions by company, contact and earliest recorded date with source trails; 16 tests and signed-in Trace3 desktop/mobile verified.
- [x] PortCo investment data: backed up profiles; imported 513 gap-only cells for 96 companies; added original/latest DTC dates and financial fields; phase/year filters and full 114-company export; removed dashboard Asana labels/unplotted lists; database mirror, 46 tests and signed-in desktop/mobile verified.
- [ ] Investment source-name review: Augment (Logistics) and eyesAtop await user confirmation of matching CRM companies; no uncertain data imported.
- [x] Rename operations filing to PortDev Ops; existing Drive folder renamed, 12 review destinations corrected after backup, unrelated metadata verified unchanged; 7 tests and signed-in filing selection passed.
- [x] Finish PortCo cleanup: four backup tabs; 21 missing IDs repaired; 22 classifications saved (HF0 → Cloud); Treeverse/UnilinQ/Enlightra corrected; all 114 IDs unique and categories canonical; four tabs verified unchanged outside 124 approved cells; signed-in Portfolio checks and full Landscapes sync passed
- [x] Audit V.I.C. capabilities; enable reviewed bulk domain edits with conflict-safe journaled saves (tests passed; live audit/select/edit/decline verified, no live reclassifications submitted)
- [x] Dell OCTO: add company field and dashboard checkboxes; seed all assignments including confirmed Distyl, Skan, Singulr and Treeverse matches
- [x] Signals: exclude exited PortCos from searches and display; verify actual company identity before showing news; test Savant Wealth Management mismatch
- [x] Asana PortCo import rules + tests; read-only preview
- [x] Owner approval of preview (unmatched names, stakeholder links)
- [x] Backup + write PortCo Profiles / Workstreams / Asana Archive tabs; new PortCos + Dell contacts
- [x] Switch app reads/writes to Venture Pulse; Portfolio Table view with column chooser; Workstreams table
- [x] Portfolio layout: Companies is the main view; "Edit portfolio" button (same size as Add company) opens Edit PortCos / Edit workstreams
- [ ] Parallel check, then Asana cut-off (Part A) — waits ~1–2 weeks of use
- [x] Part B: Events — compared, imported, readers switched to Tracker, Asana controls removed
- [ ] Final Asana cut-off (Parts A+B): remove Asana read code and V.I.C. Asana access — waits on parallel check
- [x] "Update V.I.C." quick-add button (follow-ups, actions, workstream updates)
- [x] My Actions: one-click Mark complete with Completed badge + Undo; retry on Google limits; searchable PortCo/Partner picker with correct filing
- [x] Campaign send options: individual emails, one email per company, or one email with everyone in BCC; all recipient lists separated by semicolons for Outlook
- [x] Signals (from the Signals project plan): Signals page with filters; Broadcast (LinkedIn, contacts, send to news@); Add a signal; Morning Brief "Signals to know today"; V.I.C. signal lookup and LinkedIn drafts
- [ ] Signals daily automatic scan before the Morning Brief — trigger now registers at crm.dt-capital.net; Google News + Google Search sources; goes live after the next publish
- [ ] Perplexity as an extra news source — waits on connecting Perplexity
- [x] Manual signal scan run (Nov 20)
- [x] Signals: backfill from news@ email history
- [x] Signals: enterprise watch — Hot/Warm network companies, technology and major business announcements

## Sheets read mirror (Option A)
- [x] Database copy of Sheets tabs; reads from copy, saves write-through
- [x] Scheduled check every 15 minutes (user choice) + Refresh from Sheets button
- [x] First copy run + verify pages load from copy

## Duplicate people
- [x] One duplicate check on every "add person" path (email, LinkedIn, full name + company; Network and Prospecting)
- [x] Promote to CRM moves the same Prospecting record instead of copying it
- [x] My Actions people finder: opens under the name, better ranking, merge or edit duplicates in place
- [ ] Clean up the ~89 existing duplicates — via Network → Import → Find duplicates (user reviews each merge)

## Dell statuses
- [x] Sell-In Status: new choices (Existing - Growing / Static / Concerned), one per workstream, synced to the company
- [x] Dell Leverage Dashboard (Dashboards → Dell Leverage)
- [x] Dell dashboard: company status board as the top row/main navigation (round logos, status tiles merged into board, filters far right)
- [x] Dell dashboard: status pop-up (companies, stakeholders, notes) and company pop-up (relationships, movement, stakeholders, workstreams)
- [x] Dell engagement notes: drafted by V.I.C., editable, saved only when approved
- [x] Dell dashboard: full-width status board, Sell-In/Sell-With pills by the title, BU picker top right, workstream list (company, engagement, stage track, stakeholders, current state & next steps) replaces pop-ups
- [x] Dell dashboard: remove BU chart, editable Asks of Dell column (V.I.C. suggestions), Movement right under the list
- [x] Dell dashboard: lower boxes confirmed (outcomes, products, stakeholders by BU all stay)

## Layout
- [x] Balance quarterly boxes for a single sales motion; show last-update name/date only while editing
- [x] Slightly larger quarterly bullet markers; board Sell-In/Sell-With selection filters Last quarter, Next quarter, and Dollar trending without changing saved data
- [x] Reintroduce third quarterly summary box as side-by-side Sell-In / Sell-With "Dollar trending" (Company, 25, 26 YTD, green up / red down arrow; no comment column)
- [x] Quarterly update credit beside footer pencil; V.I.C. only beside Save/Cancel during quarterly and workstream editing
- [x] Hide Financial review without deleting its code/data; color quarterly bullet markers by Sell-In / Sell-With
- [x] Dell quarterly summary: three columns with editable Existing-company Dell revenue grouped by Sell-To (Sell-In) / Sell-With, CY 25 + CY 26 YTD, no notice, muted bottom-right controls
- [x] Dell workstream stack: inline editing with tiny muted pencil/V.I.C. icons per text box; consistent foreground bullets
- [x] Dell quarterly summary: collapse/show, icon-only editing/drafting, Concerns/asks headings
- [x] All pages left-aligned and stretch to the window width
- [x] Drag-to-reorder selected columns in Edit PortCos and Edit workstreams
- [x] Balance Dell Leverage workstream column widths and spacing

## Dell statuses
- [x] New Sell-In (7) and Sell-With (8) choices; sheet values renamed with backups
- [x] Distyl Services / Exotec OEM "Not Moving Forward" statuses cleared (with backups)

## Note review
- [x] Compact filing and tracking into two columns; bottom Mark complete uses the existing review save beside + Next step; signed-in wide/narrow checks passed without saving real notes.

## PortCo descriptions
- [x] Short tagline + long description fields with pencil editor; 103 companies loaded from the edited list after backups of both sheets; old summaries cleared; emails and Landscapes read the new fields; signed-in Akka check passed.
- [ ] Ten companies not in the edited list are blank (Datometry, Entro, LayerX, Mirantis, Netskope, Regrello, Rivos, RunPod, Swish.ai, Xometry) — waiting on wording from Chris.
