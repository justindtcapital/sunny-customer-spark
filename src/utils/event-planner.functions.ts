import { createServerFn } from "@tanstack/react-start";
import type { PlannerPartnerCategory, PlannerAttendee, PlannerEvent } from "@/lib/event-planner";
import type { HistoryLink } from "@/lib/event-history";
import { requireTeamAuth } from "./team-auth";

export const fetchPlannerFn = createServerFn({ method: "GET" }).handler(async () => {
  const { readPlannerEvents, readAttendees, activeHistoryLinks, officialPortcoNames, readPlannerPartners } = await import("./event-planner.server");
  const { canonicalEventPortcos } = await import("@/lib/event-portcos");
  const { effectiveCategory, plannerCategories } = await import("@/lib/event-planner");
  try {
    const [raw, attendees, historyLinks, officialPortcos, partnerCategories, portfolio] = await Promise.all([
      readPlannerEvents(), readAttendees(), activeHistoryLinks().catch(() => [] as HistoryLink[]),
      officialPortcoNames().catch(() => [] as string[]),
      readPlannerPartners().catch(() => [] as PlannerPartnerCategory[]),
      // Exit status lives in PortCo Profiles; the Events dashboard measures coverage against active companies and colors PortCos by domain.
      (async () => {
        const [{ loadSignalPortfolio }, { isExitedSignalCompany }, { domainCategory }, { applyProfileOverrides }, { cleanPriority }] = await Promise.all([import("./signal-company.server"), import("@/lib/signal-company"), import("@/lib/types"), import("@/lib/portco-list-view"), import("@/lib/portco-matrix")]);
        const companies = await loadSignalPortfolio();
        return {
          exitedPortcos: companies.filter(isExitedSignalCompany).map((c) => c.name.trim()).filter(Boolean),
          portcoDomains: Object.fromEntries(companies.filter((c) => c.name.trim()).map((c) => [c.name.trim(), domainCategory(c.domain || "")])) as Record<string, string>,
          // DTC priority (Needle Mover / Nurture / Back Burner) per company, for the planning and white-space cards.
          portcoPriorities: Object.fromEntries(companies.filter((c) => c.name.trim()).map((c) => {
            const fields = applyProfileOverrides(c.asanaFields, c.profileOverrides) ?? {};
            const raw = Object.entries(fields).find(([k]) => /^dtc\s+priority$/i.test(k.trim()))?.[1] ?? "";
            return [c.name.trim(), cleanPriority(raw)];
          })) as Record<string, string>,
        };
      })().catch(() => ({ exitedPortcos: [] as string[], portcoDomains: {} as Record<string, string>, portcoPriorities: {} as Record<string, string> })),
    ]);
    // Show official PortCo spellings even for rows edited directly in the spreadsheet.
    // The primary partner owns partner-row categories (retired fixed partner categories read as Other).
    const cats = plannerCategories(partnerCategories);
    const events = raw.map((e) => ({ ...e, ...effectiveCategory(e, cats), portcos: canonicalEventPortcos(e.portcos, officialPortcos).portcos }));
    return { events, attendees, historyLinks, officialPortcos: [...officialPortcos].sort((x, y) => x.localeCompare(y)), partnerCategories, ...portfolio, error: "" };
  } catch (e) {
    console.error("[event-planner] read failed", e);
    return { events: [] as PlannerEvent[], attendees: [] as PlannerAttendee[], historyLinks: [] as HistoryLink[], officialPortcos: [] as string[], partnerCategories: [] as PlannerPartnerCategory[], exitedPortcos: [] as string[], portcoDomains: {} as Record<string, string>, portcoPriorities: {} as Record<string, string>, error: (e as Error).message };
  }
});

/** Official company name (lowercase) → its events from the event list, for each company's Events tab. */
export const fetchPortcoEventIndexFn = createServerFn({ method: "GET" }).handler(async () => {
  const { readPlannerEvents, officialPortcoNames } = await import("./event-planner.server");
  const { trackerEventsByPortco } = await import("@/lib/event-portcos");
  try {
    const [events, official] = await Promise.all([readPlannerEvents(), officialPortcoNames()]);
    return trackerEventsByPortco(events, official, new Date().toISOString().slice(0, 10));
  } catch (e) {
    console.error("[event-planner] PortCo event index failed", e);
    return {} as Record<string, import("@/lib/types").PortfolioEvent[]>;
  }
});

export const addPlannerEventsFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { events: Partial<PlannerEvent>[]; by: string }) => {
    if (!Array.isArray(d?.events) || d.events.length === 0) throw new Error("No events to add");
    if (d.events.length > 1000) throw new Error("Too many rows (max 1000)");
    return d;
  })
  .handler(async ({ data,context }) => {
    const { runJournalOperation } = await import("./bulk-journal.server");
    const { addPlannerEvents } = await import("./event-planner.server");
    const r = await runJournalOperation({ kind:"event-import",page:"/events",input:data.events,actor:context,run:async journal => {
      journal.step("checking event duplicates and preserving conflicts");
      const value=await addPlannerEvents(data.events,context.teamEmail);
      return { value,outcomes:value.outcomes };
    } });
    return { ...r.value,operationId:r.operationId };
  });

export const updatePlannerEventFn = createServerFn({ method: "POST" })
  .inputValidator((d: { urid: string; patch: Partial<PlannerEvent>; expectedUpdated: string }) => {
    if (!d?.urid) throw new Error("Missing event");
    return d;
  })
  .handler(async ({ data }) => {
    const { withDeadline } = await import("./request-deadline.server");
    const { updatePlannerEvent } = await import("./event-planner.server");
    return withDeadline("updatePlannerEvent", 55_000, async (step) => {
      step("checking for changes and saving");
      return updatePlannerEvent(data.urid, data.patch, data.expectedUpdated);
    });
  });






export const extractEventFromUrlFn = createServerFn({ method: "POST" })
  .inputValidator((d: { url: string }) => {
    const u = new URL(d?.url || "");
    if (!/^https?:$/.test(u.protocol)) throw new Error("Enter a web link");
    return { url: u.toString() };
  })
  .handler(async ({ data }) => {
    const { extractEventFromUrl } = await import("./event-planner.server");
    return extractEventFromUrl(data.url);
  });

export const addPlannerAttendeesFn = createServerFn({ method: "POST" })
  .inputValidator((d: { attendees: PlannerAttendee[]; linkProfiles?: boolean }) => {
    if (!Array.isArray(d?.attendees)) throw new Error("No attendees");
    return d;
  })
  .handler(async ({ data }) => {
    const { addAttendees } = await import("./event-planner.server");
    const added = await addAttendees(data.attendees);
    // Mirror the saved status onto each person's profile. Idempotent, so adding the same
    // person again retries a link that failed without creating a second attendee row.
    if (data.linkProfiles === false || !data.attendees.length) return { added, profilesLinked: 0, unlinked: [], profileWarning: "" };
    try {
      const { linkAttendeesToProfiles } = await import("./event-profile-links.server");
      const r = await linkAttendeesToProfiles(data.attendees);
      return { added, profilesLinked: r.linked, unlinked: r.unlinked.map((u) => ({ name: u.name, reason: u.reason })), profileWarning: "" };
    } catch (e) {
      console.error("[event-attendees] profile link failed", e);
      return { added, profilesLinked: 0, unlinked: [], profileWarning: "Saved to the event, but their profile could not be updated. Add them again to retry." };
    }
  });

/** Read-only: profile event links that the saved attendee lists imply and that are still missing. */
export const previewProfileLinkCatchUpFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .handler(async () => {
    const { withDeadline } = await import("./request-deadline.server");
    return withDeadline("previewProfileLinkCatchUp", 55_000, async (step) => {
      const { linkAttendeesToProfiles } = await import("./event-profile-links.server");
      step("comparing attendee lists with profiles");
      const r = await linkAttendeesToProfiles("all", { dryRun: true });
      return { linked: r.linked, byEvent: r.byEvent, notFound: r.unlinked.filter((u) => u.reason === "not-found").length, ambiguous: r.unlinked.filter((u) => u.reason === "ambiguous").length };
    });
  });

/** Writes the missing profile links from fresh data. Re-running adds nothing. */
export const applyProfileLinkCatchUpFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .handler(async () => {
    const { withDeadline } = await import("./request-deadline.server");
    return withDeadline("applyProfileLinkCatchUp", 55_000, async (step) => {
      const { linkAttendeesToProfiles } = await import("./event-profile-links.server");
      step("saving profile event links");
      const r = await linkAttendeesToProfiles("all");
      return { linked: r.linked };
    });
  });

export const mergePlannerEventsFn = createServerFn({ method: "POST" })
  .inputValidator((d: { keeper: PlannerEvent; loserUrids: string[] }) => {
    if (!d?.keeper?.urid || !Array.isArray(d.loserUrids) || !d.loserUrids.length) throw new Error("Pick events to merge");
    if (d.loserUrids.includes(d.keeper.urid)) throw new Error("Keeper cannot also be merged away");
    return d;
  })
  .handler(async ({ data }) => {
    const { withDeadline } = await import("./request-deadline.server");
    const { mergeEventsManually } = await import("./event-planner.server");
    return withDeadline("mergePlannerEvents", 55_000, async (step) => {
      step("merging events");
      return mergeEventsManually(data.keeper, data.loserUrids);
    });
  });

export const deletePlannerEventFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { urid: string; expectedUpdated: string; name?: string }) => {
    if (!d?.urid) throw new Error("Missing event");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { withDeadline } = await import("./request-deadline.server");
    const { deletePlannerEvent } = await import("./event-planner.server");
    const { logOpsEvent } = await import("./sheets.server");
    return withDeadline("deletePlannerEvent", 55_000, async (step) => {
      step("archiving and deleting event");
      const r = await deletePlannerEvent(data.urid, data.expectedUpdated, context.teamEmail);
      step("logging deletion");
      await logOpsEvent({
        action: "maintenance",
        source: "events",
        status: "ok",
        summary: `Deleted event ${data.name || data.urid}`,
        details: { by: context.teamEmail, urid: data.urid, attendees: String(r.attendees), archive: "Deleted Events tab" },
      }).catch(() => undefined);
      return r;
    });
  });

/** Read-only: propose links from past events + confirmed event activity to future Potential events. */
export const previewEventHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { year: number }) => {
    const year = Math.trunc(Number(d?.year));
    if (!(year >= 2000 && year <= 2100)) throw new Error("Pick a year");
    return { year };
  })
  .handler(async ({ data }) => {
    const { withDeadline } = await import("./request-deadline.server");
    const { readPlannerEvents, activeHistoryLinks } = await import("./event-planner.server");
    const { listHarvestedActivities, listKnowledgeRecords } = await import("./knowledge.server");
    const { reviewMap, isRegisteredActivity } = await import("./notes-inbox.server");
    const { planHistoryLinks, resolveMergedUrid } = await import("@/lib/event-history");
    const { splitList } = await import("@/lib/event-planner");
    return withDeadline("previewEventHistory", 50_000, async (step) => {
      step("reading events, activities and existing links");
      const [events, existing, acts, records, reviews] = await Promise.all([
        readPlannerEvents(true), activeHistoryLinks(true), listHarvestedActivities(), listKnowledgeRecords(), reviewMap(),
      ]);
      const from = `${data.year}-01-01`, to = `${data.year}-12-31`;
      const targets = events.filter((e) => e.status === "Potential" && e.start >= from && e.start <= to);
      const pastEvents = events.filter((e) => e.start && e.start < from);
      const typeOf = new Map(records.map((r) => [r.recordId, r.sourceType as string]));
      const activities = acts
        .filter((a) => a.date && a.date < from && a.track !== "News")
        .filter((a) => typeOf.has(a.recordId) && isRegisteredActivity(typeOf.get(a.recordId) || "", reviews.get(a.recordId)))
        .map((a) => ({
          kind: "activity" as const, id: a.activityId, name: a.title, date: a.date,
          portcos: splitList(a.portco), url: a.sourceUrl, summary: a.summary, type: a.type,
        }));
      step("matching");
      const resolved = existing.map((l) => ({ ...l, targetUrid: resolveMergedUrid(l.targetUrid, events) }));
      const plan = planHistoryLinks({ targets, pastEvents, activities, existing: resolved });
      return { ...plan, targets: targets.length };
    });
  });

export const saveEventHistoryLinksFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { links: Array<Omit<HistoryLink, "linkedBy" | "linkedAt">> }) => {
    if (!Array.isArray(d?.links) || !d.links.length) throw new Error("Nothing selected to link");
    if (d.links.length > 1000) throw new Error("Too many links (max 1000)");
    for (const l of d.links) if (!l?.targetUrid || !l.sourceId || !["event", "activity"].includes(l.kind)) throw new Error("Invalid link");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { withDeadline } = await import("./request-deadline.server");
    const { saveHistoryLinks } = await import("./event-planner.server");
    const { logOpsEvent } = await import("./sheets.server");
    return withDeadline("saveEventHistoryLinks", 50_000, async (step) => {
      step("saving links");
      const now = new Date().toISOString();
      const r = await saveHistoryLinks(data.links.map((l) => ({
        targetUrid: String(l.targetUrid), kind: l.kind, sourceId: String(l.sourceId),
        sourceName: String(l.sourceName || "").slice(0, 300), sourceDate: String(l.sourceDate || ""),
        portcos: (l.portcos || []).map(String), reason: String(l.reason || "").slice(0, 200),
        sourceUrl: String(l.sourceUrl || ""), linkedBy: context.teamEmail, linkedAt: now,
      })));
      step("logging");
      await logOpsEvent({
        action: "maintenance", source: "events", status: "ok",
        summary: `Linked ${r.added} past history item${r.added === 1 ? "" : "s"} to future events`,
        details: { by: context.teamEmail, added: String(r.added), skipped: String(r.skipped), tab: "Event History Links" },
      }).catch(() => undefined);
      return r;
    });
  });

export const unlinkEventHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { targetUrid: string; kind: string; sourceId: string }) => {
    if (!d?.targetUrid || !d.sourceId) throw new Error("Missing link");
    return d;
  })
  .handler(async ({ data }) => {
    const { removeHistoryLink } = await import("./event-planner.server");
    return { removed: await removeHistoryLink(data.targetUrid, data.kind, data.sourceId) };
  });

/** Read-only: match people's free-text event tags to planner events. */
export const previewAttendanceReconcileFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .handler(async () => {
    const { withDeadline } = await import("./request-deadline.server");
    return withDeadline("previewAttendanceReconcile", 55_000, async (step) => {
      const { readPlannerEvents, readAttendees } = await import("./event-planner.server");
      const { readContactEventTags } = await import("./sheets.server");
      const { planAttendanceReconcile } = await import("@/lib/attendance-reconcile");
      step("reading events, attendees and people's event tags");
      const [events, attendees, tags] = await Promise.all([readPlannerEvents(true), readAttendees(), readContactEventTags()]);
      step("matching");
      return { groups: planAttendanceReconcile(tags, events, attendees), tagCount: tags.length, events: events.map((e) => ({ urid: e.urid, name: e.name, start: e.start, city: (e as { city?: string }).city || "" })).sort((a, b) => a.name.localeCompare(b.name)) };
    });
  });

/** Append attendee rows for the tag→event pairs the user approved. Never edits people or events. */
export const applyAttendanceReconcileFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { choices: Record<string, string> }) => {
    if (!d?.choices || typeof d.choices !== "object" || !Object.keys(d.choices).length) throw new Error("Pick at least one match");
    return d;
  })
  .handler(async ({ data }) => {
    const { withDeadline } = await import("./request-deadline.server");
    return withDeadline("applyAttendanceReconcile", 55_000, async (step) => {
      const { readPlannerEvents, readAttendees, addAttendees } = await import("./event-planner.server");
      const { readContactEventTags } = await import("./sheets.server");
      const { planAttendanceReconcile, attendeeRowsFor } = await import("@/lib/attendance-reconcile");
      step("re-reading fresh data");
      const [events, attendees, tags] = await Promise.all([readPlannerEvents(true), readAttendees(), readContactEventTags()]);
      const rows = attendeeRowsFor(planAttendanceReconcile(tags, events, attendees), data.choices, attendees, events);
      step("saving attendees");
      return { added: rows.length ? await addAttendees(rows) : 0 };
    });
  });

/** Read-only: live person-event tags for one event's canonical + merged names (incl. people not in the CRM). */
export const fetchEventTagsFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { names: string[] }) => {
    if (!Array.isArray(d?.names) || !d.names.length || d.names.length > 20) throw new Error("Pick an event");
    return { names: d.names.map((n) => String(n)).filter(Boolean) };
  })
  .handler(async ({ data }) => {
    const { readEventTagRows } = await import("./sheets.server");
    return { tags: await readEventTagRows(data.names) };
  });

/** Break a partner out as its own planner category (row = Partner Led Events or Briefings). */
export const setPlannerPartnerFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { partner: string; row: string; remove?: boolean }) => {
    if (!d?.partner?.trim() || !d.row) throw new Error("Pick a partner");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { addPlannerPartner, removePlannerPartner } = await import("./event-planner.server");
    return data.remove ? removePlannerPartner(data.partner, data.row) : addPlannerPartner(data.partner, data.row, context.teamEmail);
  });

/** Partner names from the Partners tab (for breaking a partner out as a planner category). */
export const fetchPartnerNamesFn = createServerFn({ method: "GET" }).handler(async () => {
  const { listPartners } = await import("./partners.server");
  return (await listPartners()).map((p) => p.name).filter(Boolean).sort((a, b) => a.localeCompare(b));
});
