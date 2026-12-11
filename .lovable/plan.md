# Admin queue: event attendance on profiles, and editing event notes

## What I found

1. Attendance. When someone is added on an event page (the Invited / Attended buttons in the event side pane), the person is saved only to that event's attendee list. A person's profile builds its "events attended / invited" from a different list of person-to-event links. Nothing copies one to the other, so the profile never learns about it. The reverse direction (profile tag to event list) already exists as a reviewed catch-up; this direction does not.
2. Notes. The ticket was logged from the Admin page, but the notes it describes are the entries in the event side pane (the Actions Register). Today that register can only add entries. There is no edit control at all, for new entries or for the older "Migrated note" entries, so this is a missing capability rather than a broken save.

## Item 1: Sync event attendance to personal profiles

Approach
- When a person is added on an event page, also save the matching link on their profile in the same step, using the existing profile-link save (it already refuses duplicates and upgrades Invited to Attended).
- Status mapping: Attended shows as attended on the profile. Invited and Registered show as invited, never as attended.
- If a person is later upgraded on the event (for example Invited to Attended), the profile link is upgraded too.
- The person is matched by email first. People with no email are linked only when exactly one person in Network or Prospecting has that full name; otherwise they stay on the event list only and the confirmation message says so.
- One-time catch-up for people already added on event pages: a preview listing who would gain which event on their profile, applied only after you confirm. Re-running it changes nothing.
- After adding someone, open profile and list views refresh so the event appears without a reload.

Affected areas
- Event side pane (add person), the attendee save, Network and Prospecting profiles, the Events page admin tools (for the catch-up).

Risks
- Name-only attendees could be linked to the wrong person; handled by linking only on a unique exact match.
- Events with the same name in different years: the link uses the event's official tracker name, as profile tags already do.
- If the profile link fails after the event list saved, the person shows a warning and adding again retries without creating a second attendee row.
- Removing a link from a profile does not remove the person from the event list (unchanged from today).

## Item 2: Edit a note in the event pane

Approach
- Add an Edit control on each entry in the event's Actions Register. It opens the text in place with Save and Cancel.
- Any signed-in teammate can edit (same people who can add entries today). The entry shows "edited by <full name>, <date>".
- Saving keeps the original: the edit is stored as a newer version of the same entry and the pane shows the newest. Nothing is overwritten or deleted.
- "Migrated note" and "Migrated action needed" entries become editable too, saved back to that event's own note fields.
- Entries that come from completing a follow-up in My Actions stay read-only here, because they belong to that follow-up.
- A failed save keeps the typed text in the box and shows a clear message.

Affected areas
- Event side pane notes list, the event notes save, and the views that reuse those notes (My Actions > Events, Action with V.I.C. context).

Risks
- Two people editing the same entry: the save re-checks the current version and refuses if it changed, asking to reload.
- A note that tagged people left an informational line on those people's profiles. I would update that line's wording to match; tell me if you would rather it keep the original text.
- Only the chosen entry on the chosen event is changed; the save is keyed by the event and the entry.

## Technical details

- Item 1: `addAttendees` (event-planner.server) keeps writing "Event Attendees"; after `planAttendeeWrites`, the appended and upgraded rows are resolved to CRM people (email, then unique exact full name over the unified Contacts view, fresh read) and passed to `ensureEventAttendanceBatch` with `urid`, canonical tracker event name, type `attended` or `invited`, `ensureCatalog: false`. Pure mapping helper in `src/lib` with tests: status mapping, no Registered-as-attended, duplicate re-add is a no-op, Invited then Attended upgrades, ambiguous name is skipped. Catch-up reuses the same helper behind a preview/apply pair like the existing attendance reconcile. Client invalidates contacts/targets queries in `addPerson`.
- Item 2: new `editEventActionFn` (requireTeamAuth, zod-validated: eventUrid, actionId, note, expected previous text). Appends a revision row to the append-only "Event Actions" tab with the same action ID plus Edited By / Edited At; `readEventActions` collapses by ID, newest wins. Legacy entries save through the existing event update path with changed-fields-only. Pure collapse helper tested. Rule recorded in src/components/events/AGENTS.md.
- No database or sign-in changes.

## Checks

- Automated tests for the two rules above.
- In the app: add a person as Invited then Attended on a test event and confirm their profile; edit a note, reload, confirm the new text and that another event's notes are untouched. These need a signed-in session, so I may need you or Julia to confirm the last step in the live app.
