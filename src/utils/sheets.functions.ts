import { isLinkedInCompanyUrl } from "@/lib/portco-fields";
import { signalCompaniesWithProfiles } from "@/lib/signal-company";
import { requireTeamAuth } from "./team-auth";
import { createServerFn } from "@tanstack/react-start";
import { parseToIsoDate, todayIso } from "@/lib/sheet-date";
import {
  buildContacts,
  buildTargets,
  buildTargetCampaigns,
  buildPortfolioCompanies,
  buildAppEvents,
  addPortfolioCompany as addPortfolioCompanyServer,
  deletePortfolioCompany as deletePortfolioCompanyServer,
  bulkDeletePortfolioCompanies as bulkDeletePortfolioCompaniesServer,
  updatePortfolioCompany as updatePortfolioCompanyServer,
  addContactRow,
  appendSheetRow,
  appendInteractionRows,
  ensureTab,
  ensureColumn,
  fetchSheetTab,
  updateSheetCell,
  updateSheetCells,
  deleteSheetRows,
  
  TAB_NAMES,
  APP_EVENT_HEADERS,
  recalculateRatings as recalculateRatingsServer,
  setContactRating as setContactRatingServer,
  clearContactRatingOverride as clearContactRatingOverrideServer,
  bulkUpdateContacts as bulkUpdateContactsServer,
  bulkDeleteContacts as bulkDeleteContactsServer,
  bulkDeleteTargets as bulkDeleteTargetsServer,
  mergeContactFields as mergeContactFieldsServer,
  bulkMergeContactFields as bulkMergeContactFieldsServer,
  storeApolloRaw as storeApolloRawServer,
  logEmailActivity as logEmailActivityServer,
  buildEmailActivity as buildEmailActivityServer,
  fetchContactEmails as fetchContactEmailsServer,
  logImportResult as logImportResultServer,
  logOpsEvent as logOpsEventServer,
  buildImportHistory,
  buildOpsLog as buildOpsLogServer,
  type OpsLogEntry,
  buildOwnershipIndex as buildOwnershipIndexServer,
  buildMyContacts as buildMyContactsServer,
  buildRatingTransitions,
  buildEventSynopses,
  setEventSynopsis as setEventSynopsisServer,
  appendTargetOutreach as appendTargetOutreachServer,
  saveTargetStrategy as saveTargetStrategyServer,
  updateTargetFields as updateTargetFieldsServer,
  upsertPortcoIntros as upsertPortcoIntrosServer,
  bulkUpdateTargetFields as bulkUpdateTargetFieldsServer,
  repairTargetUrids as repairTargetUridsServer,
  repairTargetSectors as repairTargetSectorsServer,
  setPortcoIntroSource as setPortcoIntroSourceServer,
  mergePortcoIntroSource as mergePortcoIntroSourceServer,
  appendPortcoIntroRows as appendPortcoIntroRowsServer,
  appendTargetRows as appendTargetRowsServer,
  recordDailySnapshot as recordDailySnapshotServer,
  ensureEventAttendanceBatch,
  unlinkEventAttendance,
  flagContactsForFollowUp as flagContactsForFollowUpServer,
  primarySheetEmail,
  type ImportResultInput,
  type OpsLogInput,
  type DailyMetrics,
  type SnapshotResult,
  type BulkMergeUpdate,
} from "./sheets.server";
import { enrichPerson } from "./apollo.server";
import { lastGoodReader } from "@/lib/last-good";
import { normalizeInteractionType, targetKeyOf } from "@/lib/types";
import { formatEngagementSources } from "@/lib/engagement-source";
import type {
  AsanaEvent,
  Temperature,
  EngagementSource,
  BulkEditField,
  ConnectionPlan,
} from "@/lib/types";

// Real Sheets data only: on a failed read serve this instance's last good
// copy or fail visibly — never placeholder records.
const readContacts = lastGoodReader(() => buildContacts(), "Contacts");
const readTargets = lastGoodReader(() => buildTargets(), "Prospects");
const readPortfolioCompanies = lastGoodReader(async () => {
  const [companies, { readProfiles }] = await Promise.all([
    buildPortfolioCompanies(),
    import("./portco-store.server"),
  ]);
  const profiles = await readProfiles();
  return signalCompaniesWithProfiles(companies, profiles);
}, "Portfolio companies");

export const fetchContacts = createServerFn({ method: "GET" }).handler(() => readContacts());

export const fetchTargets = createServerFn({ method: "GET" }).handler(() => readTargets());

// Campaign vocabulary for the import dialogs: the distinct values already in the
// Targets "Campaign" column. Free text is still allowed — this is only the
// suggestion list, so a Sheets hiccup degrades to "type your own".
export const fetchTargetCampaigns = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return await buildTargetCampaigns();
  } catch (error) {
    console.error("Failed to fetch target campaigns:", error);
    return [] as string[];
  }
});

export const fetchPortfolioCompanies = createServerFn({ method: "GET" }).handler(() => readPortfolioCompanies());

// Add a portfolio company (new row in the "Portfolio Companies" tab).
export const addPortfolioCompany = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(
    (data: {
      name: string;
      website?: string;
      focusArea?: string;
      location?: string;
      description?: string;
      linkedinUrl?: string;
    }) => data,
  )
  .handler(async ({ data, context }) => {
    if (!data.name?.trim()) throw new Error("Company name is required");
    const res = await addPortfolioCompanyServer({
      linkedinUrl: data.linkedinUrl,
      name: data.name,
      website: data.website,
      focusArea: data.focusArea,
      location: data.location,
      description: data.description,
    });
    const { notifyLandscapesInBackground } = await import("./landscapes-sync.server");
    await notifyLandscapesInBackground(`add:${data.name}`, context.teamEmail);
    return res;
  });

// Update an existing portfolio company row (URID preferred, name fallback).
export const updatePortfolioCompany = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      urid?: string;
      matchName?: string;
      name: string;
      website?: string;
      focusArea?: string;
      location?: string;
      description?: string;
      /** Verified alternate email domains (team-only; logged). */
      domainAliases?: string[];
      /** Dismissed domain suggestions. */
      dismissedDomains?: string[];
      linkedinUrl?: string;
      /** Profile edits (saved to "PortCo Profiles"), each with the value the editor started from. */
      profileChanges?: { field: string; original: string; value: string }[];
      /** Create the sheet row when no matching row is found (Asana-only portcos). */
      upsertNew?: boolean;
    }) => {
      if (!data.name?.trim()) throw new Error("Company name is required");
      if (data.profileChanges && (!Array.isArray(data.profileChanges) || data.profileChanges.length > 20 || data.profileChanges.some((c) => typeof c?.field !== "string" || c.field.length > 80 || typeof c.original !== "string" || typeof c.value !== "string" || c.original.length > 2000 || c.value.length > 2000)))
        throw new Error("Invalid profile fields");
      if (data.linkedinUrl !== undefined && !isLinkedInCompanyUrl(data.linkedinUrl))
        throw new Error("LinkedIn URL must be a linkedin.com/company/… page");
      if (data.domainAliases && (!Array.isArray(data.domainAliases) || data.domainAliases.length > 30))
        throw new Error("Invalid domain list");
      if (data.dismissedDomains && (!Array.isArray(data.dismissedDomains) || data.dismissedDomains.length > 200))
        throw new Error("Invalid dismissed list");
      return data;
    },
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { profileChanges, ...rest } = data;
    const res = await updatePortfolioCompanyServer(rest);
    if (profileChanges?.length && res.updated) {
      const { saveProfileFields } = await import("./portco-store.server");
      const { teamMemberFor } = await import("@/lib/user-ownership");
      await saveProfileFields({ urid: res.urid || data.urid, company: data.name, changes: profileChanges }, teamMemberFor(context.teamEmail)?.displayName || context.teamEmail);
    }
    if (data.domainAliases && res.updated) {
      const who = context.teamEmail || "teammate";
      await logOpsEventServer({
        action: "maintenance",
        source: "company_domains",
        status: res.rejectedDomains?.length ? "warning" : "ok",
        summary: `Email domains for ${data.name}: ${data.domainAliases.join(", ") || "none"}`,
        details: { by: who, rejected: res.rejectedDomains?.map((r) => `${r.domain} (${r.reason})`).join("; ") || "" },
      });
    }
    if (res.updated) {
      const { notifyLandscapesInBackground } = await import("./landscapes-sync.server");
      await notifyLandscapesInBackground(`update:${data.name}`, context.teamEmail);
    }
    return res;
  });

// Delete a portfolio company (by stable URID, falling back to exact name match).
export const deletePortfolioCompany = createServerFn({ method: "POST" })
  .inputValidator((data: { urid?: string; name?: string }) => data)
  .handler(async ({ data }) => {
    return await deletePortfolioCompanyServer(data);
  });

// Delete many portfolio companies in one sheet pass (URID preferred, name fallback).
export const bulkDeletePortfolioCompanies = createServerFn({ method: "POST" })
  .inputValidator((data: { entries: { urid?: string; name?: string }[] }) => data)
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkDeletePortfolioCompanies", data, context, async () => {
    return await bulkDeletePortfolioCompaniesServer(data.entries || []);
  
    });
  });

// App-added events (stored in the Sheet's "App Events" tab — never written to Asana).
export const fetchAppEvents = createServerFn({ method: "GET" }).handler(
  async (): Promise<AsanaEvent[]> => {
    try {
      return await buildAppEvents();
    } catch (error) {
      console.error("Failed to fetch app events from Google Sheets:", error);
      return [];
    }
  },
);

export const addAppEvent = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      name: string;
      date: string;
      status?: string;
      type?: string;
      lead?: string;
      format?: string;
      role?: string;
      sectors?: string[];
      portcos?: string[];
    }) => data,
  )
  .handler(async ({ data }) => {
    await ensureTab(TAB_NAMES.appEvents, APP_EVENT_HEADERS);
    // Column order must match APP_EVENT_HEADERS:
    // Name, Date, Status, Type, Lead, Format, Role, Sectors, PortCos
    await appendSheetRow(TAB_NAMES.appEvents, [
      data.name,
      data.date,
      data.status || "",
      data.type || "",
      data.lead || "",
      data.format || "",
      data.role || "",
      (data.sectors || []).join(", "),
      (data.portcos || []).join(", "),
    ]);
    await logOpsEventServer({
      action: "sync",
      source: "app_event",
      status: "ok",
      summary: `App event catalog · ${data.name}${data.date ? ` · ${data.date}` : ""}`,
      records: 1,
      details: {
        name: data.name,
        date: data.date,
        type: data.type || "",
        status: data.status || "",
      },
      items: [data.name],
    });
    return { success: true };
  });

// ── Write-back functions ─────────────────────────────────────

export const addNote = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      noteContent: string;
      requiresFollowUp: boolean;
      followUpDue?: string;
      owner?: string;
      /** Interaction type for the trail entry; defaults to "note". */
      type?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const now = todayIso();
    await appendInteractionRows([
      {
        email: data.contactEmail,
        date: now,
        summary: data.noteContent,
        type: normalizeInteractionType(data.type),
        requiresFollowUp: data.requiresFollowUp,
        followUpDue: data.followUpDue,
        owner: data.owner,
      },
    ]);
    return { success: true };
  });

export const addEvent = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      eventName: string;
      type: string;
      urid?: string;
      date?: string;
      /** Ensure App Events catalog row (default true). */
      ensureCatalog?: boolean;
      /**
       * Stamp the contact's Follow Up Flag (default true for attended, false for
       * invited). Keeps post-event outreach visible on Network.
       */
      flagFollowUp?: boolean;
    }) => data,
  )
  .handler(async ({ data }) => {
    const email = primarySheetEmail(data.contactEmail);
    if (!email || !data.eventName.trim()) {
      return { success: false as const, error: "Missing email or event name" };
    }
    const type = (data.type || "attended").toLowerCase() === "invited" ? "invited" : "attended";
    const { canonicalTrackerEventName } = await import("./event-planner.server");
    data = { ...data, eventName: await canonicalTrackerEventName(data.eventName) };
    const res = await ensureEventAttendanceBatch([
      {
        email,
        eventName: data.eventName.trim(),
        date: data.date,
        type,
        urid: data.urid,
        ensureCatalog: data.ensureCatalog !== false,
        catalogType: "meeting",
      },
    ]);
    // Attended uploads default to follow-up so names aren't lost after the event.
    const wantFollowUp = data.flagFollowUp ?? type === "attended";
    let followUpsFlagged = 0;
    if (wantFollowUp) {
      followUpsFlagged = (await flagContactsForFollowUpServer([email])).updated;
    }
    await logOpsEventServer({
      action: "sync",
      source: "event_attendance",
      status: "ok",
      summary: `Event ${type} · ${email} ← ${data.eventName.trim()}${followUpsFlagged ? " · follow-up flagged" : ""}`,
      records: res.attendanceWritten,
      details: {
        email,
        event: data.eventName.trim(),
        type,
        attendanceWritten: res.attendanceWritten,
        catalogWritten: res.catalogWritten,
        skipped: res.skipped,
        followUpsFlagged,
      },
      items: [`${email} ← ${data.eventName.trim()} [${type}]`],
    });
    return { success: true as const, ...res, followUpsFlagged };
  });

// Prospecting profiles: add event links for one or many prospects. Appends to the
// shared CRM "Events" tab (URID, else email; URID-only allowed for prospects with
// no email). Existing links are never replaced and duplicates are skipped after a
// fresh read. No follow-up flag is stamped — prospects track follow-ups separately.
export const linkProspectEvents = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      items: { urid?: string; email?: string; eventName: string; type: "attended" | "invited" }[];
    }) => data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data }) => {
    const items = (data.items || [])
      .filter((i) => (i.eventName || "").trim() && ((i.urid || "").trim() || (i.email || "").trim()))
      .map((i) => ({
        email: i.email || "",
        eventName: i.eventName.trim(),
        type: i.type === "invited" ? ("invited" as const) : ("attended" as const),
        urid: (i.urid || "").trim() || undefined,
        allowUridOnly: true,
        ensureCatalog: true,
        catalogType: "meeting",
      }));
    if (!items.length) return { attendanceWritten: 0, catalogWritten: 0, skipped: 0 };
    // People are only ever linked to real Event Tracker events (canonical names).
    const { canonicalTrackerEventName } = await import("./event-planner.server");
    const canonical = new Map<string, string>();
    for (const n of new Set(items.map((i) => i.eventName))) canonical.set(n, await canonicalTrackerEventName(n));
    for (const i of items) i.eventName = canonical.get(i.eventName) || i.eventName;
    const res = await ensureEventAttendanceBatch(items);
    await logOpsEventServer({
      action: "sync",
      source: "event_attendance",
      status: "ok",
      summary: `Prospect events · ${res.attendanceWritten} linked${res.skipped ? ` · ${res.skipped} already linked` : ""}`,
      records: res.attendanceWritten,
      details: { ...res },
      items: items.slice(0, 50).map((i) => `${i.email || i.urid} ← ${i.eventName} [${i.type}]`),
    }).catch(() => {});
    return res;
  });

// Unlink one event from one person. Append-only: stamps "Removed At" (or appends
// a stamped row for a legacy Event-cell link); the event itself is untouched.
export const removeEventLink = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { urid?: string; email?: string; eventName: string; type: "attended" | "invited" }) => data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data }) => {
    const res = await unlinkEventAttendance({
      urid: data.urid,
      email: data.email,
      eventName: data.eventName,
      type: data.type === "invited" ? "invited" : "attended",
    });
    await logOpsEventServer({
      action: "edit",
      source: "event_attendance",
      status: "ok",
      summary: `Event unlinked · ${data.email || data.urid} ✕ ${data.eventName.trim()} [${data.type}]`,
      records: 1,
      details: { ...res },
    }).catch(() => {});
    return { success: true as const, ...res };
  });

export const addPortcoIntro = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      portcoName: string;
      /** Single source (legacy) or multi-select list. */
      source?: EngagementSource | EngagementSource[];
      sources?: EngagementSource[];
      urid?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const now = new Date().toISOString().split("T")[0];
    const sources = data.sources?.length
      ? data.sources
      : Array.isArray(data.source)
        ? data.source
        : data.source
          ? [data.source]
          : (["direct introduction"] as EngagementSource[]);
    await appendPortcoIntroRowsServer([
      {
        email: data.contactEmail,
        portcoName: data.portcoName,
        date: now,
        source: formatEngagementSources(sources),
        urid: data.urid,
      },
    ]);
    return { success: true };
  });

// Replace engagement source(s) in place (inline multi-select on the contact panel).
export const setPortcoIntroSource = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      portcoName: string;
      source?: EngagementSource | EngagementSource[];
      sources?: EngagementSource[];
      urid?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const sources = data.sources?.length
      ? data.sources
      : Array.isArray(data.source)
        ? data.source
        : data.source
          ? [data.source]
          : (["direct introduction"] as EngagementSource[]);
    return setPortcoIntroSourceServer(
      data.contactEmail,
      data.portcoName,
      sources,
      data.urid,
    );
  });

/** Add one source onto an existing engagement when sync determines it applies. */
export const mergePortcoIntroSource = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      portcoName: string;
      source: EngagementSource;
      urid?: string;
    }) => data,
  )
  .handler(async ({ data }) =>
    mergePortcoIntroSourceServer(data.contactEmail, data.portcoName, data.source, data.urid),
  );

export const addContact = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      name: string;
      role: string;
      company: string;
      email: string;
      phone: string;
      location: string;
      prime: string;
      sector: string;
      temperature: string;
      /** Canonical RecordSource; defaults to "Manual Entry". */
      source?: string;
      sourceContext?: string;
      /** Apollo enrichment extras. */
      headline?: string;
      employmentHistory?: string;
      /** Sourced LinkedIn profile URL (written to the "LinkedIn" column). */
      linkedinUrl?: string;
      /** Keep on Network CRM even if employer matches a PortCo name. */
      skipPortfolioSector?: boolean;
      /** Stamp the Contacts "Follow Up Flag" column TRUE on create. */
      followUp?: boolean;
    }) => data,
  )
  .handler(async ({ data }) => {
    // Reuse instead of duplicating: an email already in Network or Prospecting is never added again.
    const { findSavedPersonByEmail } = await import("./bulk-import.server");
    const existing = await findSavedPersonByEmail(data.email);
    if (existing) {
      throw new Error(`${existing.name} is already in ${existing.where} with this email — open that person instead.`);
    }
    // Ensure the Source columns exist before the header-aware append writes them.
    await ensureColumn(TAB_NAMES.contacts, "Source");
    if (data.followUp) await ensureColumn(TAB_NAMES.contacts, "Follow Up Flag");
    if (data.sourceContext) await ensureColumn(TAB_NAMES.contacts, "Source Context");
    const res = await addContactRow({
      ...data,
      linkedin: data.linkedinUrl,
      source: data.source || "Manual Entry",
    });
    if (!res.created) {
      const where = res.existing.status.trim().toLowerCase() === "prospecting" ? "Prospecting" : "the Network";
      throw new Error(`${res.existing.name || "This person"} is already in ${where}${res.existing.reason === "email" ? " with this email" : res.existing.reason === "linkedin" ? " with this LinkedIn" : " at this company"} — open that person instead.`);
    }
    return { success: true };
  });

export const addTarget = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      firstName: string;
      lastName: string;
      company: string;
      role: string;
      linkedin: string;
      email: string;
      phone?: string;
      location: string;
      sector: string;
      stage: string;
      source: string;
      researchPurpose: string;
      reasonSurfaced?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    // Header-aware append (stamps a stable URID; tolerant of column order).
    await appendTargetRowsServer([
      {
        firstName: data.firstName,
        lastName: data.lastName,
        company: data.company,
        role: data.role,
        linkedin: data.linkedin,
        email: data.email,
        phone: data.phone || "",
        location: data.location,
        sector: data.sector,
        stage: data.stage,
        source: data.source,
        researchPurpose: data.researchPurpose,
        reasonSurfaced: data.reasonSurfaced || "",
      },
    ]);
    return { success: true };
  });

// Batch import for the Targeting paste/upload flows. Dedupes each incoming row
// against existing targets (by targetKeyOf) and within the batch, then appends
// the survivors in one header-aware write. Returns added + duplicate counts.
export const importTargets = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      targets: Array<{
        firstName: string;
        lastName: string;
        company: string;
        role: string;
        linkedin: string;
        email: string;
        phone?: string;
        location: string;
        sector: string;
        stage: string;
        source: string;
        researchPurpose: string;
        reasonSurfaced?: string;
        prime?: string;
        followUp?: boolean;
      }>;
      /** Applied to every row in the batch (list-level tagging). */
      campaign?: string;
      event?: string;
      portcoTags?: string[];
      /** Contact Prime applied to every row. */
      prime?: string;
      /** Flag every imported row for follow-up (event rosters). */
      followUp?: boolean;
    }) => data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { runJournalOperation } = await import("./bulk-journal.server");
    const { importTargetRows } = await import("./bulk-import.server");
    const { canonicalTrackerEventName } = await import("./event-planner.server");
    // Uploads may only tag people to real Event Tracker events (never typed names).
    if (data.event?.trim()) data = { ...data, event: await canonicalTrackerEventName(data.event) };
    const result = await runJournalOperation({ kind:"target-import",page:"/targeting",input:data,actor:context,run:async journal => {
      const value=await importTargetRows(data,journal);
      return { value,outcomes:value.outcomes };
    } });
    return { ...result.value,operationId:result.operationId };
  });

// Persist a single outreach attempt for a target (Target Outreach tab).
export const logTargetOutreach = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      targetKey: string;
      id: string;
      date: string;
      method: string;
      summary: string;
      urid?: string;
      /** Portfolio companies mentioned during the touch. */
      portcos?: string[];
      /** Activity GID when the entry mirrors a synced email. */
      sourceGid?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    if (!data.targetKey?.trim() && !data.urid?.trim()) return { success: false };
    await appendTargetOutreachServer(
      data.targetKey,
      {
        id: data.id,
        date: data.date,
        method: data.method,
        summary: data.summary,
        portcos: data.portcos || [],
        sourceGid: data.sourceGid || "",
      },
      data.urid,
    );
    // PortCo mentions surface on the portfolio views too, keyed by the target's
    // email (same shape the contact-side sync writes).
    const email = (data.targetKey || "").includes("@") ? data.targetKey.trim() : "";
    if (email && (data.portcos || []).length > 0) {
      await upsertPortcoIntrosServer(
        (data.portcos || []).map((portcoName) => ({
          email,
          portcoName,
          date: data.date,
          source: "Direct Introduction",
        })),
      ).catch((e) => console.error("logTargetOutreach: portco upsert failed", e));
    }
    return { success: true };
  });

// Toggle / clear a target's follow-up flag and due date (Targets tab columns).
export const setTargetFollowUp = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { targetKey: string; urid?: string; followUp: boolean; due?: string }) => data,
  )
  .handler(async ({ data }) => {
    if (!data.targetKey?.trim() && !data.urid?.trim()) return { success: false };
    return await updateTargetFieldsServer(
      data.targetKey,
      {
        followUpFlag: data.followUp ? "TRUE" : "FALSE",
        followUpDue: data.followUp ? (data.due || "").trim() : "",
      },
      data.urid,
    );
  });

// Persist edited / Apollo-enriched target fields back to the Targets tab.
export const updateTargetFields = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { targetKey: string; fields: Record<string, string | undefined>; urid?: string }) =>
      data,
  )
  .handler(async ({ data }) => {
    if (!data.targetKey?.trim() && !data.urid?.trim()) return { success: false };
    return await updateTargetFieldsServer(data.targetKey, data.fields || {}, data.urid);
  });

// Backfill missing / de-duplicate URIDs on the Targets tab so every row is stably
// keyable (URID column only — data columns untouched). Idempotent.
export const repairTargetUrids = createServerFn({ method: "POST" }).middleware([requireTeamAuth])
  .handler(async ({ context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("repairTargetUrids", {}, context, async () => {
  const res = await repairTargetUridsServer();
  if (res.filled > 0 || res.deduped > 0) {
    await logOpsEventServer({
      action: "maintenance",
      source: "targets_urid",
      status: "ok",
      summary: `Repaired target IDs · ${res.filled} filled, ${res.deduped} de-duplicated (of ${res.total})`,
      records: res.filled + res.deduped,
      details: { filled: res.filled, deduped: res.deduped, total: res.total },
    });
  }
  return res;

    });
  });

// Clean the Targets "Sector" column: canonical industry casing, and job-title
// text cleared (moved into a blank Role). Idempotent; only Sector/blank Role.
export const repairTargetSectors = createServerFn({ method: "POST" }).middleware([requireTeamAuth])
  .handler(async ({ context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("repairTargetSectors", {}, context, async () => {
  const res = await repairTargetSectorsServer();
  if (res.cleared > 0 || res.normalized > 0) {
    await logOpsEventServer({
      action: "maintenance",
      source: "targets_sector",
      status: "ok",
      summary: `Cleaned target sectors · ${res.normalized} normalized, ${res.cleared} cleared (of ${res.total})`,
      records: res.cleared + res.normalized,
      details: res,
    });
  }
  return res;

    });
  });



// Batch-set fields (e.g. Stage) across many targets in one write. Overwrites by
// default; pass fillOnly to leave non-blank cells untouched.
export const bulkUpdateTargetFields = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      entries: { key?: string; urid?: string; fields: Record<string, string | undefined> }[];
      fillOnly?: boolean;
    }) => data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkUpdateTargetFields", data, context, async () => {
    const res = await bulkUpdateTargetFieldsServer(data.entries, { fillOnly: data.fillOnly });
    if (res.updated > 0) {
      // Distinct field names touched across the batch (e.g. "stage").
      const fields = [...new Set(data.entries.flatMap((e) => Object.keys(e.fields || {})))].join(
        ", ",
      );
      await logOpsEventServer({
        action: "edit",
        source: "targets",
        status: "ok",
        summary: `Updated ${res.updated} target${res.updated !== 1 ? "s" : ""}${fields ? ` · ${fields}` : ""}`,
        records: res.updated,
        details: { fields },
      });
    }
    return res;
  
    });
  });

// Mass Apollo research over selected targets: enrich each person and
// NON-DESTRUCTIVELY fill blank fields (role/company/phone/location/sector/linkedin,
// plus name if the row is nameless) in ONE batched sheet write. Apollo never
// overwrites curated cells. Matched by stable URID with a target-key fallback.
export const bulkResearchTargets = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      targets: {
        key?: string;
        urid?: string;
        name?: string;
        email?: string;
        company?: string;
        linkedinUrl?: string;
      }[];
    }) => data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkResearchTargets", data, context, async () => {
    const entries: {
      key?: string;
      urid?: string;
      fields: Record<string, string | undefined>;
    }[] = [];
    let matched = 0;
    let notFound = 0;
    let failed = 0;

    for (const t of data.targets) {
      const parts = (t.name || "").trim().split(/\s+/).filter(Boolean);
      // Nothing to match on → count as a miss rather than calling Apollo blind.
      if (!t.email && !t.linkedinUrl && parts.length === 0) {
        notFound++;
        continue;
      }
      try {
        const r = await enrichPerson({
          email: t.email || undefined,
          firstName: parts[0] || undefined,
          lastName: parts.slice(1).join(" ") || undefined,
          organizationName: t.company || undefined,
          linkedinUrl: t.linkedinUrl || undefined,
        });
        if (!r.found) {
          notFound++;
          continue;
        }
        matched++;
        const location = [r.city, r.state].filter(Boolean).join(", ");
        const resolvedName = r.name || [r.firstName, r.lastName].filter(Boolean).join(" ");
        entries.push({
          key: t.key,
          urid: t.urid,
          fields: {
            name: resolvedName || undefined,
            title: r.title || undefined,
            company: r.company || undefined,
            email: r.email || undefined,
            phone: r.phone || undefined,
            location: location || undefined,
            sector: r.industry || undefined,
            linkedinUrl: r.linkedinUrl || undefined,
          },
        });
      } catch (e) {
        console.error("[bulkResearchTargets] enrich failed", e);
        failed++;
      }
    }

    const res = await bulkUpdateTargetFieldsServer(entries, { fillOnly: true });
    if (matched > 0 || res.updated > 0) {
      await logOpsEventServer({
        action: "enrich",
        source: "targets_apollo",
        status: "ok",
        summary: `Apollo research · matched ${matched}/${data.targets.length}, ${res.updated} updated${notFound ? `, ${notFound} no match` : ""}${failed ? `, ${failed} failed` : ""}`,
        records: res.updated,
        details: { matched, notFound, failed },
      });
    }
    return { matched, notFound, failed, updated: res.updated };
  
    });
  });

// Persist the latest AI connection plan for a target (Target Strategy tab).
export const saveTargetConnectionStrategy = createServerFn({ method: "POST" })
  .inputValidator((data: { targetKey: string; plan: ConnectionPlan; urid?: string }) => data)
  .handler(async ({ data }) => {
    if (!data.targetKey?.trim() && !data.urid?.trim()) return { success: false, savedAt: "" };
    const savedAt = await saveTargetStrategyServer(data.targetKey, data.plan, data.urid);
    return { success: true, savedAt };
  });

// Record today's headline counts and return the baseline to diff against (Home deltas).
export const recordHomeSnapshot = createServerFn({ method: "POST" })
  .inputValidator((data: DailyMetrics) => data)
  .handler(async ({ data }): Promise<SnapshotResult> => recordDailySnapshotServer(data));

export const resolveFollowUp = createServerFn({ method: "POST" })
  .inputValidator((data: { contactEmail: string; noteContent: string; resolved: boolean }) => data)
  .handler(async ({ data }) => {
    const rows = await fetchSheetTab(TAB_NAMES.interactions);
    if (rows.length < 2) return { success: false };

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const emailIdx = headers.indexOf("contact email");
    const noteIdx = headers.indexOf("note content");
    const resolvedIdx = headers.indexOf("follow up resolved");

    if (emailIdx === -1 || noteIdx === -1 || resolvedIdx === -1) {
      throw new Error("Could not find required columns in Notes tab");
    }

    // Find matching row (skip header, so data row 1 = sheet row 2)
    const emailLower = data.contactEmail.toLowerCase();
    for (let i = 1; i < rows.length; i++) {
      const rowEmail = (rows[i][emailIdx] || "").trim().toLowerCase();
      const rowNote = (rows[i][noteIdx] || "").trim();
      if (rowEmail === emailLower && rowNote === data.noteContent.trim()) {
        const colLetter = String.fromCharCode(65 + resolvedIdx); // A=0, B=1, ...
        const cellRange = `${colLetter}${i + 1}`;
        await updateSheetCell(TAB_NAMES.interactions, cellRange, data.resolved ? "TRUE" : "FALSE");
        return { success: true };
      }
    }
    return { success: false };
  });

// ── Interaction trail editing ────────────────────────────────
// Locate a Notes row by contact email + its current note content (optionally the
// timestamp too, when several notes share text). Returns the 1-based sheet row.
function findInteractionRow(
  rows: string[][],
  headers: string[],
  email: string,
  noteContent: string,
  date?: string,
): number {
  const emailIdx = headers.indexOf("contact email");
  const noteIdx = headers.indexOf("note content");
  const dateIdx = headers.indexOf("timestamp");
  if (emailIdx === -1 || noteIdx === -1) return -1;
  const emailLower = email.trim().toLowerCase();
  const note = noteContent.trim();
  let fallback = -1;
  for (let i = 1; i < rows.length; i++) {
    if ((rows[i][emailIdx] || "").trim().toLowerCase() !== emailLower) continue;
    if ((rows[i][noteIdx] || "").trim() !== note) continue;
    if (date && dateIdx !== -1) {
      const want = parseToIsoDate(date) || date.trim();
      const got = parseToIsoDate(rows[i][dateIdx] || "") || (rows[i][dateIdx] || "").trim();
      if (got === want) return i + 1;
      if (fallback === -1) fallback = i + 1;
      continue;
    }
    return i + 1;
  }
  return fallback;
}

function colLetters(idx: number): string {
  let out = "";
  let n = idx;
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * Edit an existing interaction (Notes row): type, note text, follow-up flag and
 * resolved state. Matched by contact email + the note's current content.
 */
export const updateInteraction = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      /** Current note text in the sheet (match key). */
      originalNote: string;
      /** Timestamp of the row, used to disambiguate duplicates. */
      date?: string;
      note?: string;
      type?: string;
      requiresFollowUp?: boolean;
      resolved?: boolean;
      followUpDue?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    if (data.followUpDue !== undefined) await ensureColumn(TAB_NAMES.interactions, "Follow Up Due");
    const rows = await fetchSheetTab(TAB_NAMES.interactions);
    if (rows.length < 2) return { success: false };
    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const rowNumber = findInteractionRow(
      rows,
      headers,
      data.contactEmail,
      data.originalNote,
      data.date,
    );
    if (rowNumber === -1) return { success: false };

    const writes: { range: string; value: string }[] = [];
    const push = (header: string, value: string) => {
      const idx = headers.indexOf(header);
      if (idx !== -1) writes.push({ range: `${colLetters(idx)}${rowNumber}`, value });
    };
    if (data.followUpDue !== undefined) push("follow up due", parseToIsoDate(data.followUpDue) || "");
    if (data.note !== undefined) push("note content", data.note);
    if (data.type !== undefined) push("type", data.type);
    if (data.requiresFollowUp !== undefined) {
      push("requires follow up", data.requiresFollowUp ? "TRUE" : "FALSE");
    }
    if (data.resolved !== undefined) push("follow up resolved", data.resolved ? "TRUE" : "FALSE");
    if (writes.length === 0) return { success: false };

    await updateSheetCells(TAB_NAMES.interactions, writes);
    return { success: true };
  });

/** Delete an interaction row from the Notes tab. */
export const deleteInteraction = createServerFn({ method: "POST" })
  .inputValidator((data: { contactEmail: string; note: string; date?: string }) => data)
  .handler(async ({ data }) => {
    const rows = await fetchSheetTab(TAB_NAMES.interactions);
    if (rows.length < 2) return { success: false };
    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const rowNumber = findInteractionRow(rows, headers, data.contactEmail, data.note, data.date);
    if (rowNumber === -1) return { success: false };
    const removed = await deleteSheetRows(TAB_NAMES.interactions, [rowNumber]);
    return { success: removed > 0 };
  });



// Update fields on an existing contact row (matched by email). Used to persist
// Apollo enrichment back to the sheet. Only the provided fields are written, and
// only those that have a matching column in the Contacts tab. Email is the match
// key and is never changed here (it identifies the row across the other tabs).
export const updateContact = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      email: string;
      title?: string;
      company?: string;
      phone?: string;
      location?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const rows = await fetchSheetTab(TAB_NAMES.contacts);
    if (rows.length < 2) return { success: false, updated: 0 };

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const emailIdx = headers.indexOf("email");
    if (emailIdx === -1) throw new Error("Could not find Email column in Contacts tab");

    // Map our field names to the actual Contacts sheet column headers.
    const FIELD_HEADERS: Record<string, string> = {
      title: "role",
      company: "company",
      phone: "phone number",
      location: "location",
    };

    const target = data.email.trim().toLowerCase();
    for (let i = 1; i < rows.length; i++) {
      if ((rows[i][emailIdx] || "").trim().toLowerCase() !== target) continue;

      let updated = 0;
      for (const [field, header] of Object.entries(FIELD_HEADERS)) {
        const value = (data as Record<string, string | undefined>)[field];
        if (value === undefined) continue;
        const colIdx = headers.indexOf(header);
        if (colIdx === -1) continue;
        const colLetter = String.fromCharCode(65 + colIdx); // Contacts is A–L, single letter
        await updateSheetCell(TAB_NAMES.contacts, `${colLetter}${i + 1}`, value);
        updated++;
      }
      return { success: true, updated };
    }
    return { success: false, updated: 0 };
  });

// Clear a contact's "Follow Up Flag" (used by My Actions to complete/delete
// flagged Network follow-ups that have no interaction row).
export const clearContactFollowUpFlag = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string }) => data)
  .handler(async ({ data }) => {
    const rows = await fetchSheetTab(TAB_NAMES.contacts);
    if (rows.length < 2) return { success: false };
    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const emailIdx = headers.indexOf("email");
    const flagIdx = headers.indexOf("follow up flag");
    if (emailIdx === -1 || flagIdx === -1) return { success: false };
    const target = data.email.trim().toLowerCase();
    for (let i = 1; i < rows.length; i++) {
      if ((rows[i][emailIdx] || "").trim().toLowerCase() !== target) continue;
      await updateSheetCell(TAB_NAMES.contacts, `${colLetters(flagIdx)}${i + 1}`, "FALSE");
      return { success: true };
    }
    return { success: false };
  });

// Recompute all unlocked contacts' ratings from activity, persist changes, and
// log them to the Rating History tab.
export const recalculateRatings = createServerFn({ method: "POST" }).handler(async () =>
  recalculateRatingsServer(),
);

// Manually set + lock a contact's rating (stops auto-updates for that contact).
export const setContactRating = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string; tier: Temperature; urid?: string }) => data)
  .handler(async ({ data }) => setContactRatingServer(data.email, data.tier, data.urid));

// Unlock a contact so the automatic scorecard governs its rating again.
export const clearContactRatingOverride = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string; urid?: string }) => data)
  .handler(async ({ data }) => clearContactRatingOverrideServer(data.email, data.urid));

// Bulk-edit one profile field (status/location/sector/prime/title/company)
// across many contacts, persisted to the Contacts sheet in one batched write.
export const bulkUpdateContacts = createServerFn({ method: "POST" })
  .inputValidator((data: { emails: string[]; field: BulkEditField; value: string }) => data)
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkUpdateContacts", data, context, async () => {
    const res = await bulkUpdateContactsServer(data.emails, data.field, data.value);
    if (res.updated > 0) {
      await logOpsEventServer({
        action: "edit",
        source: "contacts",
        status: "ok",
        summary: `Bulk-edited ${res.updated} contact${res.updated !== 1 ? "s" : ""} · ${data.field} → ${data.value}`,
        records: res.updated,
        details: { field: data.field, value: data.value },
      });
    }
    return res;
  
    });
  });

// Hard-delete the given contacts (by email) from the Contacts sheet. Permanent.
export const bulkDeleteContacts = createServerFn({ method: "POST" })
  .inputValidator((data: { emails: string[] }) => data)
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkDeleteContacts", data, context, async () => {
    const res = await bulkDeleteContactsServer(data.emails);
    if (res.deleted > 0) {
      await logOpsEventServer({
        action: "delete",
        source: "contacts",
        status: "ok",
        summary: `Deleted ${res.deleted} contact${res.deleted !== 1 ? "s" : ""}`,
        records: res.deleted,
        items: data.emails.filter(Boolean),
      });
    }
    return res;
  
    });
  });

// Hard-delete the given targets (by stable URID, or derived target key) from the
// Targets sheet. Permanent.
export const bulkDeleteTargets = createServerFn({ method: "POST" })
  .inputValidator((data: { entries: { key?: string; urid?: string }[] }) => data)
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkDeleteTargets", data, context, async () => {
    const res = await bulkDeleteTargetsServer(data.entries);
    if (res.deleted > 0) {
      await logOpsEventServer({
        action: "delete",
        source: "targets",
        status: "ok",
        summary: `Deleted ${res.deleted} target${res.deleted !== 1 ? "s" : ""}`,
        records: res.deleted,
        items: data.entries.map((e) => e.key || e.urid || "").filter(Boolean),
      });
    }
    return res;
  
    });
  });

// Non-destructive contact field merge. source "user" = human edit (writes all,
// stamps user-owned); source "apollo" = fill-only enrichment that never
// overwrites human-edited fields. Single path for edits and enrichment.
export const mergeContactFields = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      email: string;
      fields: Record<string, string | undefined>;
      source: "user" | "apollo";
      urid?: string;
    }) => data,
  )
  .handler(async ({ data }) =>
    mergeContactFieldsServer(data.email, data.fields, data.source, data.urid),
  );

// Archive the full Apollo payload for a contact (nothing is ever lost).
export const storeApolloRaw = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string; payload: unknown }) => data)
  .handler(async ({ data }) => {
    await storeApolloRawServer(data.email, data.payload);
    return { success: true };
  });

// ── Bulk actions (multi-contact) ─────────────────────────────

// Mass Apollo enrichment: enrich each selected contact and non-destructively
// fill blank fields (title/company/phone/location/sector/headline/employment
// history) in ONE batched sheet write. Apollo never overwrites human-edited
// fields; a portfolio-company employer forces sector "Portfolio". The full
// payload is archived per matched contact.
export const bulkEnrichContacts = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { contacts: { email: string; name: string; company?: string; urid?: string }[] }) =>
      data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkEnrichContacts", data, context, async () => {
    const updates: BulkMergeUpdate[] = [];
    let matched = 0;
    let notFound = 0;
    let failed = 0;

    for (const c of data.contacts) {
      const email = (c.email || "").trim();
      if (!email) {
        failed++;
        continue;
      }
      const parts = (c.name || "").trim().split(/\s+/);
      try {
        const r = await enrichPerson({
          email,
          firstName: parts[0] || undefined,
          lastName: parts.slice(1).join(" ") || undefined,
          organizationName: c.company || undefined,
        });
        if (!r.found) {
          notFound++;
          continue;
        }
        matched++;
        // Archive the raw payload (best-effort).
        storeApolloRawServer(email, r).catch(() => {});
        const location = [r.city, r.state].filter(Boolean).join(", ");
        const employment = (r.employmentHistory || [])
          .map((j) => {
            const base = [j.title, j.company].filter(Boolean).join(" @ ");
            return j.current ? `${base} (current)` : base;
          })
          .filter(Boolean)
          .join("; ");
        const today = new Date().toISOString().split("T")[0];
        updates.push({
          email,
          urid: c.urid,
          fields: {
            title: r.title || undefined,
            company: r.company || undefined,
            email: r.email || undefined,
            phone: r.phone || undefined,
            location: location || undefined,
            sector: r.industry || undefined,
            linkedinUrl: r.linkedinUrl || undefined,
            headline: r.headline || undefined,
            employmentHistory: employment || undefined,
            apolloEnriched: "TRUE",
            apolloEnrichedDate: today,
          },
        });
      } catch (e) {
        console.error("[bulkEnrichContacts] enrich failed for", email, e);
        failed++;
      }
    }

    const res = await bulkMergeContactFieldsServer(updates, "apollo");
    if (matched > 0 || res.updated > 0 || failed > 0 || notFound > 0) {
      await logOpsEventServer({
        action: "enrich",
        source: "contacts_apollo",
        status: failed > 0 && matched === 0 ? "error" : "ok",
        summary: `Apollo enrich · matched ${matched}/${data.contacts.length}, ${res.updated} updated${notFound ? `, ${notFound} no match` : ""}${failed ? `, ${failed} failed` : ""}`,
        records: res.updated,
        details: { matched, notFound, failed, requested: data.contacts.length },
        items: updates.slice(0, 40).map((u) => {
          const fields = Object.keys(u.fields || {}).join(", ");
          return `${u.email}${fields ? ` · ${fields}` : ""}`;
        }),
      });
    }
    return { matched, notFound, failed, updated: res.updated };
  
    });
  });

// Mass "areas of interest" load: infer each contact's interest domains from
// title/company/sector and PERSIST them to the sheet. Fill-only — a contact
// whose "Areas of Interest" cell already has a value (manual curation) is left
// untouched (the merge decides this from the real sheet cell, since the client's
// areasOfInterest is often auto-inferred at read time). Deterministic + free.
export const bulkLoadInterests = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contacts: {
        email: string;
        urid?: string;
        title?: string;
        company?: string;
        sector?: string;
      }[];
    }) => data,
  )
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { auditBulk } = await import("./bulk-journal.server");
    return auditBulk("bulkLoadInterests", data, context, async () => {
    const { inferInterestAreas } = await import("@/lib/interest-domains");
    const updates: BulkMergeUpdate[] = [];
    let inferred = 0;

    for (const c of data.contacts) {
      const areas = inferInterestAreas(c.title || "", c.company || "", c.sector || "");
      if (areas.length === 0) continue;
      inferred++;
      updates.push({
        email: c.email,
        urid: c.urid,
        fields: { areasOfInterest: areas.join(", ") },
      });
    }

    // Fill-only: persist inferred areas only where the sheet cell is blank.
    const res = await bulkMergeContactFieldsServer(updates, "user", true);
    return { inferred, updated: res.updated };
  
    });
  });

// Fresh existing-contact emails (lowercased), for commit-time dedup.
export const fetchContactEmails = createServerFn({ method: "GET" }).handler(async () =>
  fetchContactEmailsServer(),
);

// Persist a per-import summary row to the Import History tab.
export const logImportResult = createServerFn({ method: "POST" })
  .inputValidator((data: ImportResultInput) => data)
  .handler(async ({ data }) => {
    await logImportResultServer(data);
    return { success: true };
  });

// Append a row to the unified Ops Log (import / export / sync audit trail).
export const logOpsEvent = createServerFn({ method: "POST" }).middleware([requireTeamAuth])
  .inputValidator((data: OpsLogInput) => data)
  .handler(async ({ data }) => {
    await logOpsEventServer(data);
    return { success: true };
  });

/** BD/GTM activity GIDs owned by the signed-in teammate. */
export const fetchOwnershipIndex = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string }) => data)
  .handler(async ({ data }) => buildOwnershipIndexServer(data.email));

/** Personalized Home attention queue + follow-up count for the signed-in user. */
export const fetchMyAttention = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string }) => data)
  .handler(async ({ data }) => {
    const { networkContacts, buildAttentionQueue, hasOpenFollowUp } =
      await import("@/lib/attention-queue");
    const { teamProfile } = await import("@/lib/user-ownership");
    const profile = teamProfile(data.email);
    // Mark PortCo people (company match, not just sector) so they never get a level-based nudge.
    const { markPortCoContacts } = await import("@/lib/contact-kind");
    const portcoNames = (await buildPortfolioCompanies().catch(() => [])).map((p) => p.name);
    const mine = networkContacts(markPortCoContacts(await buildMyContactsServer(data.email), portcoNames));
    const queue = buildAttentionQueue(mine);
    return {
      firstName: profile?.firstName || "there",
      displayName: profile?.displayName || data.email,
      myContactCount: mine.length,
      openFollowUps: mine.filter(hasOpenFollowUp).length,
      attention: queue.slice(0, 4),
      attentionTotal: queue.length,
      ownedGids: (await buildOwnershipIndexServer(data.email)).ownedGids,
    };
  });

/** Contacts attributed to the signed-in user (for Network “My contacts”). */
export const fetchMyContacts = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string }) => data)
  .handler(async ({ data }) => {
    const { networkContacts } = await import("@/lib/attention-queue");
    return networkContacts(await buildMyContactsServer(data.email));
  });

// Recent imports for the Import History panel (newest first).
export const fetchImportHistory = createServerFn({ method: "GET" }).handler(async () =>
  buildImportHistory(),
);

// The per-action audit trail (Ops Log tab), newest first — powers the /activity view.
export const fetchOpsLog = createServerFn({ method: "GET" }).middleware([requireTeamAuth]).handler(
  async (): Promise<OpsLogEntry[]> => {
    try {
      return await buildOpsLogServer();
    } catch (error) {
      console.error("Failed to fetch ops log from Google Sheets:", error);
      throw new Error("Activity history is unavailable. Please refresh later.");
    }
  },
);

// Per-event synopses (#3). { eventNameLower: synopsis }. Empty on failure.
export const fetchEventSynopses = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return await buildEventSynopses();
  } catch (e) {
    console.error("fetchEventSynopses failed:", e);
    return {} as Record<string, string>;
  }
});

// Save (append) an event synopsis row.
export const saveEventSynopsis = createServerFn({ method: "POST" })
  .inputValidator((data: { eventName: string; synopsis: string }) => data)
  .handler(async ({ data }) => {
    await setEventSynopsisServer(data.eventName, data.synopsis);
    return { success: true };
  });

// Rating-change events (network progression, #9). Empty array on any failure.
export const fetchRatingTransitions = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return await buildRatingTransitions();
  } catch (e) {
    console.error("fetchRatingTransitions failed:", e);
    return [];
  }
});

// All logged outreach emails (newest first) for Event/PortCo activity views.
export const fetchEmailActivity = createServerFn({ method: "GET" }).handler(async () =>
  buildEmailActivityServer(),
);

// Log a sent email with its type + linked portco/event (action tracking).
export const logEmailActivity = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      subject: string;
      emailType: string;
      linkedPortco?: string;
      linkedEvent?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    await logEmailActivityServer(data);
    return { success: true };
  });

/**
 * Close the loop when a drafted email is opened/sent: Notes trail + Email
 * Activity + Ops Log. Used by EmailDraftDialog so every entry point (CRM,
 * Signals, Targeting, Home) persists the same way.
 */
export const recordEmailSent = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactEmail: string;
      contactName?: string;
      subject: string;
      emailType: string;
      linkedPortcos?: string[];
      linkedEvent?: string;
      urid?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const email = (data.contactEmail || "").split(";")[0]?.trim() || "";
    if (!email) return { ok: false as const, error: "No contact email" };

    const portcos = (data.linkedPortcos || []).map((p) => p.trim()).filter(Boolean);
    const tag =
      portcos.length > 0
        ? ` [PortCo: ${portcos.join(", ")}]`
        : data.linkedEvent
          ? ` [Event: ${data.linkedEvent}]`
          : data.emailType && data.emailType !== "General"
            ? ` [${data.emailType}]`
            : "";
    const subject = (data.subject || "").trim();
    const summary =
      (subject ? `Email sent: ${subject}` : `Email sent to ${email}`) + tag;
    const today = todayIso();
    const sourceRef = `email-sent:${email.toLowerCase()}:${today}:${subject.slice(0, 80).toLowerCase()}`;

    await appendInteractionRows([
      {
        email,
        date: today,
        summary,
        type: "email",
        requiresFollowUp: false,
        urid: data.urid,
        sourceRef,
      },
    ]);

    await logEmailActivityServer({
      contactEmail: email,
      subject,
      emailType: data.emailType || "General",
      linkedPortco: portcos.join("; ") || undefined,
      linkedEvent: data.linkedEvent,
    });

    if (data.linkedEvent?.trim()) {
      try {
        await ensureEventAttendanceBatch([
          {
            email,
            eventName: data.linkedEvent.trim(),
            date: today,
            type: "invited",
            urid: data.urid,
            ensureCatalog: true,
            catalogType: "meeting",
          },
        ]);
      } catch (e) {
        console.error("[recordEmailSent] event attendance failed:", e);
      }
    }

    await logOpsEventServer({
      action: "sync",
      source: "email_sent",
      status: "ok",
      summary: `Email sent · ${data.contactName || email} · ${subject || "(no subject)"}`,
      records: 1,
      details: {
        email,
        emailType: data.emailType || "General",
        portcos: portcos.join("; ") || "",
        event: data.linkedEvent || "",
      },
      items: [`${email} ← ${summary}`],
    });

    return { ok: true as const, summary };
  });


// Network Pyramid inputs (movement log, per-tier targets, prospects). Fetched
// only when the pyramid is expanded.
export const fetchNetworkPyramid = createServerFn({ method: "GET" }).handler(async () => {
  const { buildNetworkPyramidData } = await import("./sheets.server");
  try {
    return { ...(await buildNetworkPyramidData()), error: null as string | null };
  } catch (e) {
    console.error("fetchNetworkPyramid failed", e);
    return { movements: [], targets: {} as Record<string, number>, prospects: [], error: "Couldn't load network movement data." };
  }
});

export const saveNetworkTargets = createServerFn({ method: "POST" })
  .inputValidator((data: { targets: Record<string, number> }) => data)
  .handler(async ({ data }) => {
    const { saveNetworkTargets: save } = await import("./sheets.server");
    await save(data.targets);
    return { success: true };
  });
