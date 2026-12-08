# External dashboards, starting with Dan Mitchell's OCTO dashboard

## What you get

1. The Dashboards page keeps its four tiles exactly as they are. Below them, a new **External dashboards** section lists each external dashboard with its audience, who can open it, a Copy link button, Preview and Manage.
2. An external dashboard is a single standalone page: no side menu, no links into the rest of Venture Pulse, and only the details chosen for that audience.
3. Only the people you name can open it. Each dashboard has its own list of dell.com addresses; anyone else is turned away, even with the link.
4. A viewer can change only the fields that dashboard marks as editable. Everything else is read-only.
5. The first one is for Dan Mitchell (OCTO): the portfolio companies you select that have Dell workstreams, with their workstreams, stakeholders and Dell status, plus an OCTO status dropdown he can edit.

## How a viewer gets in

1. The viewer opens the link and sees a plain sign-in page asking for their dell.com email.
2. If the address is on that dashboard's list, a sign-in link is emailed to it. Clicking the link opens the dashboard. (Correction to my earlier note: a typed code needs emails sent from your own domain, which is not set up; the link gives the same proof of ownership and can be switched to a code later.) An address that is not on the list gets nothing and sees a neutral "check your email" message, so the page does not reveal who is on the list.
3. They stay signed in on that device and can sign out.
4. Your team can open every external dashboard with the normal team sign-in, to preview what the viewer sees.
5. If an external viewer tries any other Venture Pulse address, they see a "no access" page instead of the app.

## Dan Mitchell's dashboard

Shown, read-only:
- Company name and logo, grouped by company
- Each Dell workstream: name, Sell-In or Sell-With (purple and orange dots as on Dell Leverage)
- Dell status for each workstream (Sell-In Status / Sell With Dell Status)
- Dell stakeholders, by name and title only
- Dell-facing notes for each workstream, the same wording shown on Dell Leverage (asks are left out)

Editable by Dan:
- **OCTO status** per company, as a one-choice dropdown using Dan's list from your screenshot, in this order: New (logged), New (tracking), Exploratory (questionnaire), Exploratory (defining fit), Exploratory (investment), Exploratory (negotiation), Active (recommended), Active (solution), Active (GTM), Active (DTC), Active (AI for), Active (other), Passed (no fit), Passed (check back). The screenshot is two cropped pieces, so tell me if any choice sits between Active (DTC) and Active (AI for).
- The new list replaces the current four choices everywhere (PortCo profile, Dell Leverage filter and pills). Companies tagged today keep showing their old value until you confirm a mapping; I will list them with a suggested new value for your yes or no, and change nothing before that.
- **OCTO notes** per company: an open text box where he summarizes status, actions or the current state of his reviews. Saved only when he clicks Save.

Never sent to his page: DTC status, priorities, owners, internal notes, asks, investment figures, contact details of stakeholders, and any company you did not select.

His status changes save to the same OCTO status your team sees on the PortCo profile and Dell Leverage. OCTO notes are a new field on each PortCo profile, so your team can read them there. Each change is recorded with his name and the time in the existing change history. Completed and No Success workstreams are hidden, as on Dell Leverage.

## Private links

- Each dashboard gets its own long random link (for example `/d/k7Qm2xVb9RtLz4HsWp3Ny8`), not a readable name, so links cannot be guessed and one link says nothing about another.
- The sign-in page and the dashboard are branded **DTC Venture Pulse** with the DTC box logo already used in the app, and have no menu or links into the app. Before sign-in the page shows only that branding and the email box, not the dashboard's name or contents. Search engines are told not to list it.
- The word "Dell" appears nowhere in the page's own wording: the sign-in asks for a "work email", and headings read Sell-In status, Sell-With status, Stakeholders, OCTO status and OCTO notes. Status values that contain the word (such as Engaged / Progressing) are unaffected, and notes your team wrote are shown as written, so a note that mentions Dell would still show it.
- Hiding is not the protection: every other page and every data request is refused for anyone who is not on your team, so knowing the main address gets a viewer nowhere.
- The link will still begin with crm.dt-capital.net, because that is where the app lives. If you want a different-looking address (for example a separate dt-capital.net subdomain used only for external dashboards), that can be connected afterwards; it is not part of this plan.

## Managing external dashboards (team only)

When anyone on your team opens an external dashboard, a small edit pencil appears beside the title (viewers never see it). It opens the same Manage panel, where you can change the page title and add or remove viewers.


From the pencil, or from Manage in the External dashboards section, the panel lets you:
- Change the page title
- Pick the companies shown (searchable list limited to companies with Dell workstreams)
- Add or remove the dell.com addresses allowed to open it (Dan's address is added here)
- Turn the dashboard on or off; off shows viewers "This dashboard is not available"
- See the most recent viewer edits

New kinds of external dashboards are built on request, one purposeful layout at a time. They reuse the same access list, sign-in, and editable-field rules, so each new one is only its own layout and field list.

## Build order

1. Storage for dashboards, allowed viewers and viewer edits.
2. Viewer sign-in with emailed link, and the rule that keeps viewers out of the rest of the app.
3. New OCTO status list and OCTO notes field.
4. Server-side read (approved fields only) and save (listed viewer, selected companies, allowed fields and choices only).
5. The standalone viewer page with the team-only pencil.
6. External dashboards section and Manage panel on the Dashboards page.
7. Create Dan's dashboard, empty of companies and viewers until you choose them.
8. Tests, then checks as a team member and as an address that is not listed.

## Risks

- Dell's mail filters may delay, quarantine or pre-open the sign-in email, which comes from Lovable's default sender. If that happens, the fix is sending from your own domain (dt-capital.net), which needs a one-time email domain setup.
- Outside viewers can only reach the sign-in page if the published site is open to the public; I will check that setting during the build.
- Some companies carry two OCTO statuses today; the new list allows one, so those need your pick during the mapping.
- OCTO status edits by Dan and by your team go to the same field. A save is refused with a "refresh and try again" message if someone else changed that company's OCTO status in between, rather than overwriting.

## Technical details

- Routes: `src/routes/d.$token.tsx` rendered outside the app shell, with its own `head()` ("DTC Venture Pulse" title, `robots: noindex`), `src/assets/dtc-logo.jpg` in the header, and a test that the page's label constants contain no "Dell". `AuthGate` in `__root.tsx` returns a bare `<Outlet />` for `/d/*` (like `/auth`), and for any other path first checks the signed-in email with `allowedTeamEmail`; a non-team session renders a no-access screen. First build step verifies how `useAuth().email` treats non-team sessions today and adjusts.
- Tables (Lovable Cloud, with grants and RLS in the same migration):
  - `external_dashboards` (token unique, 22+ random URL-safe characters generated server-side, title, audience, kind, config jsonb for selected company URIDs/keys, editable_fields text[], active, created_by, timestamps)
  - `external_dashboard_viewers` (dashboard_id, email lowercase, added_by; unique per dashboard+email; trigger rejects non-dell.com addresses)
  - `external_dashboard_edits` (dashboard_id, viewer_email, company_key, field, old_value, new_value, created_at)
  - Policies: team members (`is_team_member()`) read/write the first two and read the third. Viewers get no direct table access; all viewer reads and writes go through server functions.
- Access: new `requireExternalViewer` middleware on top of `requireSupabaseAuth`: confirmed email, and either a team email or an `@dell.com` address present in that dashboard's viewer list, with the dashboard active. Checked on every read and save, never only in the page.
- Sign-in: `requestExternalLinkFn(token, email)` checks the viewer list server-side and only then sends the built-in magic link (`signInWithOtp`, `shouldCreateUser: true`, `emailRedirectTo` the same `/d/$token` page); always returns the same neutral response. Built-in auth emails carry a link, not a code; a typed code would need custom auth emails on a verified sender domain.
- Read: `fetchExternalDashboardFn(token)` reuses `readWorkstreams`, `readProfiles`, `buildContacts`, `dellRowsFrom`, then maps through a new pure whitelist helper `src/lib/external-dashboard.ts` (company, logo domain, workstream name, motion, statuses, stakeholder name/title, octoStatuses, and engagementNotes passed through sanitizeDellNote when the dashboard's config enables notes, as this one does). Unit tests assert that dtcStatus, asks, internal notes, owners and unselected companies never appear.
- Save: `saveExternalFieldFn(token, company, field, values)` validates field against the dashboard's `editable_fields` and a code whitelist (only `OCTO_FIELD` and the OCTO notes field for this kind), company against the dashboard's selection, values against `OCTO_OPTIONS`; then calls the existing `saveProfileFields` with a fresh read and conflict check, `by` set to the viewer's email, and writes an `external_dashboard_edits` row. Tests cover: unlisted viewer refused, unselected company refused, other field refused, invalid value refused.
- OCTO notes: new `Dell OCTO Notes` text field in `portco-fields-schema` (PortCo Profiles sheet column), added to the code whitelist of viewer-editable fields for this dashboard kind, length-capped and stored as plain text. `OCTO_OPTIONS` in `src/lib/dell-octo.ts` becomes the 14 new values and the field becomes single-choice; legacy values stay readable (shown as-is, not selectable) until the confirmed remap is applied as a backed-up, logged write.
- Team UI: the viewer page shows the title pencil only when the session passes `allowedTeamEmail`; title and viewer changes go through team server functions.
- Team hub UI: `ExternalDashboardsSection` on `dashboards.index.tsx` and a Manage sheet, using team server functions under `requireTeamAuth`.
- Memory and rules: update the Simple login memory to note that external dashboard viewers use an emailed sign-in link on their own page while team sign-in stays Google and password; add an AGENTS.md rule that external dashboards read only through whitelist helpers and viewer-scoped server functions.
