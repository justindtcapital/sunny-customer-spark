import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";
import { eventActionTrailRef, eventActionTrailSummary, eventRecordId, sanitizeTaggedPeople } from "@/lib/event-actions";

const personSchema = z.object({
  name: z.string().max(200),
  email: z.string().max(200).default(""),
  company: z.string().max(200).default(""),
});

const isoDateOpt = z
  .string()
  .refine(
    (s) =>
      !s ||
      (/^\d{4}-\d{2}-\d{2}$/.test(s) &&
        Number.isFinite(Date.parse(`${s}T00:00:00Z`)) &&
        new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s),
    "Choose a valid date",
  );

const logInput = z
  .object({
    eventUrid: z.string().trim().min(1).max(120),
    note: z.string().trim().max(4000).default(""),
    people: z.array(personSchema).max(20).default([]),
    followUp: z
      .object({
        title: z.string().trim().min(1).max(300),
        due: isoDateOpt.default(""),
        owner: z.string().trim().max(200).default(""),
      })
      .optional(),
  })
  .refine((d) => !!d.note || !!d.followUp?.title, {
    message: "Enter what happened or add a follow-up.",
  });

export const fetchEventActionsFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { eventUrid: string }) => z.object({ eventUrid: z.string().trim().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const [{ readEventActions }, knowledge] = await Promise.all([
      import("./event-planner.server"),
      import("./knowledge.server"),
    ]);
    const [allActions, activities, undoneRaw] = await Promise.all([
      readEventActions().catch(() => []),
      knowledge.listHarvestedActivities().catch(() => []),
      knowledge.getHarvestState("action-undone").catch(() => ""),
    ]);
    const actions = allActions.filter((a) => a.eventUrid === data.eventUrid);
    return {
      actions,
      activities,
      undone: undoneRaw.split(",").filter(Boolean),
    };
  });

export const logEventActionFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: z.input<typeof logInput>) => logInput.parse(d))
  .handler(async ({ data, context }) => {
    const [{ readPlannerEvents, appendEventAction }, knowledge, sheets, { sha256Hex }, { canonicalOwnerName }, { withDeadline }] =
      await Promise.all([
        import("./event-planner.server"),
        import("./knowledge.server"),
        import("./sheets.server"),
        import("./sha256"),
        import("@/lib/user-ownership"),
        import("./request-deadline.server"),
      ]);

    return withDeadline("logEventAction", 40_000, async (step) => {
      step("loading event");
      const events = await readPlannerEvents();
      const event = events.find((e) => e.urid === data.eventUrid);
      if (!event) throw new Error("This event could not be found. Reload and try again.");

      const now = new Date().toISOString();
      const today = now.slice(0, 10);
      const author = canonicalOwnerName(context.teamEmail) || context.teamEmail;
      const people = sanitizeTaggedPeople(data.people);
      const peopleNames = people.map((p) => p.name || p.email).join(", ");
      const followUpOwner = data.followUp ? (canonicalOwnerName(data.followUp.owner || author) || author) : "";
      const seed = `${data.eventUrid}:${now}:${author}:${data.note}:${data.followUp?.title || ""}`;
      const hash = sha256Hex(seed).slice(0, 16);
      const actionId = `evact:${hash}`;
      const followUpId = data.followUp ? `eventfu:${hash}` : "";

      step("saving event action");
      const saved = await appendEventAction({
        id: actionId,
        eventUrid: event.urid,
        eventName: event.name,
        date: today,
        author,
        note: data.note,
        people,
        followUpId,
        followUpTitle: data.followUp?.title || "",
        followUpDue: data.followUp?.due || "",
        followUpOwner,
        createdAt: now,
      });

      if (data.followUp && followUpId) {
        step("saving follow-up to My Actions");
        await knowledge.saveHarvestedActivities([
          {
            activityId: followUpId,
            recordId: eventRecordId(event.urid),
            date: data.followUp.due || "",
            track: "Follow-up",
            type: "follow-up",
            title: data.followUp.title,
            portco: event.portcos.join(", "),
            person: peopleNames,
            owner: followUpOwner,
            summary: data.note || data.followUp.title,
            sourceUrl: "",
            createdAt: now,
          },
        ]);
      }

      // Record an informational interaction row for each tagged Network CRM contact so their timeline stays complete.
      const taggedWithEmail = people.filter((p) => p.email);
      if (taggedWithEmail.length > 0) {
        step("logging contact interaction trail");
        const contacts = await sheets.buildContacts().catch(() => []);
        const byEmail = new Map(contacts.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c]));
        const sourceRef = eventActionTrailRef(actionId);
        const summary = eventActionTrailSummary({
          eventName: event.name, note: data.note || "",
          followUpTitle: data.followUp?.title || "", followUpDue: data.followUp?.due || "",
        });
        const rows = taggedWithEmail
          .map((p) => byEmail.get(p.email.toLowerCase()))
          .filter((c): c is NonNullable<typeof c> => !!c)
          .filter((c) => !c.interactions.some((i) => i.sourceRef === sourceRef))
          .map((c) => ({
            urid: c.urid,
            email: c.email,
            date: today,
            summary,
            type: "event" as const,
            requiresFollowUp: false,
            resolved: false,
            sourceRef,
            owner: author,
          }));
        if (rows.length) await sheets.appendInteractionRows(rows).catch((e) => console.error("[event-actions] CRM trail write failed", e));
      }

      return { entry: saved };
    });
  });
const editInput = z.object({
  eventUrid: z.string().trim().min(1).max(120),
  /** A register entry ID, or "legacy:notes:<urid>" / "legacy:actions:<urid>" for the event's own note fields. */
  itemId: z.string().trim().min(1).max(200),
  note: z.string().trim().min(1, "A note can't be empty.").max(4000),
  expectedNote: z.string().max(8000),
});

/** Edit the text of one note on one event. Follow-ups, tagged people and other events are untouched. */
export const editEventActionFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: z.input<typeof editInput>) => editInput.parse(d))
  .handler(async ({ data, context }) => {
    const [planner, { canonicalOwnerName }, { withDeadline }] = await Promise.all([
      import("./event-planner.server"),
      import("@/lib/user-ownership"),
      import("./request-deadline.server"),
    ]);
    return withDeadline("editEventAction", 40_000, async (step) => {
      const legacy = data.itemId === `legacy:notes:${data.eventUrid}` ? "notes" as const
        : data.itemId === `legacy:actions:${data.eventUrid}` ? "actionsNeeded" as const : null;
      if (legacy) {
        step("checking the event note");
        const event = (await planner.readPlannerEvents(true)).find((e) => e.urid === data.eventUrid);
        if (!event) throw new Error("This event could not be found. Reload and try again.");
        if ((event[legacy] || "").trim() !== data.expectedNote.trim())
          throw new Error("Someone else just changed this note. Reload to see the latest version, then edit again.");
        step("saving the event note");
        const saved = await planner.updatePlannerEvent(data.eventUrid, { [legacy]: data.note }, event.updated);
        return { note: saved[legacy], event: saved, profileWarning: "" };
      }
      if (!data.itemId.startsWith("evact:")) throw new Error("This entry comes from a follow-up and can't be edited here.");
      step("saving the note");
      const entry = await planner.editEventAction({
        eventUrid: data.eventUrid, actionId: data.itemId, note: data.note, expectedNote: data.expectedNote,
        editedBy: canonicalOwnerName(context.teamEmail) || context.teamEmail,
      });
      // The copy of this note on each tagged person's profile follows the edit.
      let profileWarning = "";
      if (entry.people.some((p) => p.email)) {
        step("updating tagged people's profiles");
        try {
          const sheets = await import("./sheets.server");
          await sheets.updateInteractionSummaryBySourceRef(eventActionTrailRef(entry.id), eventActionTrailSummary(entry));
        } catch (e) {
          console.error("[event-actions] profile copy update failed", e);
          profileWarning = "The note is saved on the event, but the copy on the tagged people's profiles could not be updated. Your next edit to this note will update them.";
        }
      }
      return { note: entry.note, event: null, profileWarning };
    });
  });
