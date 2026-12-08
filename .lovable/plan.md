# External dashboards, starting with Dan Mitchell's OCTO dashboard

## What you get

1. The Dashboards page keeps its four tiles exactly as they are. Below them, a new **External dashboards** section lists each external dashboard with its audience, who can open it, a Copy link button, Preview and Manage.
2. An external dashboard is a single standalone page: no side menu, no links into the rest of Venture Pulse, and only the details chosen for that audience.
3. Only the people you name can open it. Each dashboard has its own list of dell.com addresses; anyone else is turned away, even with the link.
4. A viewer can change only the fields that dashboard marks as editable. Everything else is read-only.
5. The first one is for Dan Mitchell (OCTO): the portfolio companies you select that have Dell workstreams, with their workstreams, stakeholders and Dell status, plus an OCTO status dropdown he can edit.

## How a viewer gets in

1. The viewer opens the link and sees a plain sign-in page asking for their dell.com email.
2. If the address is on that dashboard's list, a one-time code is emailed to it. Typing the code opens the dashboard. An address that is not on the list gets nothing and sees a neutral "check your email" message, so the page does not reveal who is on the list.
3. They stay signed in on that device and can sign out from the page.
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
- **OCTO status** per company: Evaluating, Proof of life, Internal use - AI-4, ISV ecosystem. It allows more than one choice, as today, because some companies already carry two.

Never sent to his page: DTC status, priorities, owners, internal notes, asks, investment figures, contact details of stakeholders, and any company you did not select.

His changes save to the same OCTO status your team sees on the PortCo profile and Dell Leverage, and each change is recorded with his name and the time in the existing change history. Completed and No Success workstreams are hidden, as on Dell Leverage.

## Managing external dashboards (team only)

From the External dashboards section, Manage opens a panel to:
- Pick the companies shown (searchable list limited to companies with Dell workstreams)
- Add or remove the dell.com addresses allowed to open it (Dan's address is added here)
- Turn the dashboard on or off; off shows viewers "This dashboard is not available"
- See the most recent viewer edits

New kinds of external dashboards are built on request, one purposeful layout at a time. They reuse the same access list, sign-in, and editable-field rules, so each new one is only its own layout and field list.

## Build order

1. Storage for dashboards, allowed viewers and viewer edits.
2. Viewer sign-in with emailed code, and the rule that keeps viewers out of the rest of the app.
3. Server-side read for the OCTO dashboard that sends only the approved fields.
4. Server-side save for OCTO status, limited to the listed viewer, the selected companies and the four allowed values.
5. The standalone viewer page (desktop and phone).
6. External dashboards section and Manage panel on the Dashboards page.
7. Create the "Dell OCTO - Dan Mitchell" dashboard, empty of companies and viewers until you choose them in Manage.
8. Tests and a signed-in check as a team member and as a non-listed address.

## Risks

- Dell's mail filters may delay or quarantine the code email, which comes from Lovable's default sender. If that happens, the fix is sending from your own domain (dt-capital.net), which needs a one-time email domain setup.
- The published site must stay reachable without a Lovable login for outside viewers to reach the sign-in page. I will check the current setting during the build and tell you if it needs changing.
- OCTO status edits by Dan and by your team go to the same field. A save is refused with a "refresh and try again" message if someone else changed that company's OCTO status in between, rather than overwriting.

## Technical details

- Routes: `src/routes/external.$slug.tsx` rendered outside the app shell. `AuthGate` in `__root.tsx` returns a bare `<Outlet />` for `/external/*` (like `/auth`), and for any other path first checks the signed-in email with `allowedTeamEmail`; a non-team session renders a no-access screen. First build step verifies how `useAuth().email` treats non-team sessions today and adjusts.
- Tables (Lovable Cloud, with grants and RLS in the same migration):
  - `external_dashboards` (slug unique, title, audience, kind, config jsonb for selected company URIDs/keys, editable_fields text[], active, created_by, timestamps)
  - `external_dashboard_viewers` (dashboard_id, email lowercase, added_by; unique per dashboard+email; trigger rejects non-dell.com addresses)
  - `external_dashboard_edits` (dashboard_id, viewer_email, company_key, field, old_value, new_value, created_at)
  - Policies: team members (`is_team_member()`) read/write the first two and read the third. Viewers get no direct table access; all viewer reads and writes go through server functions.
- Access: new `requireExternalViewer` middleware on top of `requireSupabaseAuth`: confirmed email, and either a team email or an `@dell.com` address present in that dashboard's viewer list, with the dashboard active. Checked on every read and save, never only in the page.
- Sign-in: `requestExternalCodeFn(slug, email)` checks the viewer list server-side and only then triggers the email one-time code (`signInWithOtp`, `shouldCreateUser: true`); always returns the same neutral response. The page verifies with `verifyOtp`. First step confirms the default auth email carries the 6-digit code; if it only carries a link, the link returns to the same `/external/$slug` page.
- Read: `fetchExternalDashboardFn(slug)` reuses `readWorkstreams`, `readProfiles`, `buildContacts`, `dellRowsFrom`, then maps through a new pure whitelist helper `src/lib/external-dashboard.ts` (company, logo domain, workstream name, motion, statuses, stakeholder name/title, octoStatuses, and engagementNotes passed through sanitizeDellNote when the dashboard's config enables notes, as this one does). Unit tests assert that dtcStatus, asks, internal notes, owners and unselected companies never appear.
- Save: `saveExternalFieldFn(slug, company, field, values)` validates field against the dashboard's `editable_fields` and a code whitelist (only `OCTO_FIELD` for this kind), company against the dashboard's selection, values against `OCTO_OPTIONS`; then calls the existing `saveProfileFields` with a fresh read and conflict check, `by` set to the viewer's email, and writes an `external_dashboard_edits` row. Tests cover: unlisted viewer refused, unselected company refused, other field refused, invalid value refused.
- Team UI: `ExternalDashboardsSection` on `dashboards.index.tsx` and a Manage sheet, using team server functions under `requireTeamAuth`.
- Memory and rules: update the Simple login memory to note that external dashboard viewers use an emailed code on their own page while team sign-in stays Google and password; add an AGENTS.md rule that external dashboards read only through whitelist helpers and viewer-scoped server functions.
