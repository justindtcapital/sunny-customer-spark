import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { CalendarPlus, CheckCircle2, Pencil, Sparkles, Undo2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ActionContext } from "@/components/actions/ActionComposer";
import { useAuth } from "@/lib/auth-context";
import { ACTION_OWNERS } from "@/lib/action-owners";
import { quickFollowUpDates } from "@/lib/action-thread";
import {
  buildEventRegisterTimeline,
  eventRecordId,
  formatEventContextText,
  type EventActionPerson,
  type EventTimelineItem,
} from "@/lib/event-actions";
import type { PlannerAttendee, PlannerEvent } from "@/lib/event-planner";
import { reportingDay } from "@/lib/home-momentum";
import type { Contact, TargetLead } from "@/lib/types";
import { teamMemberFor } from "@/lib/user-ownership";
import { editEventActionFn, fetchEventActionsFn, logEventActionFn } from "@/utils/event-actions.functions";
import { completeHomeNoteFollowUp } from "@/utils/home.functions";

interface Candidate extends EventActionPerson {
  kind: "Attendee" | "Network" | "Prospect";
}

export function EventActionsRegister({
  event,
  attendees,
  contacts,
  prospects,
  onActionWithVic,
  onEventSaved,
}: {
  event: PlannerEvent;
  attendees: PlannerAttendee[];
  contacts: Contact[];
  prospects: TargetLead[];
  onActionWithVic: (ctx: ActionContext) => void;
  /** Called with the saved event after one of its own (migrated) notes is edited. */
  onEventSaved?: (e: PlannerEvent) => void;
}) {
  const { email } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const fetchActions = useServerFn(fetchEventActionsFn);
  const logAction = useServerFn(logEventActionFn);
  const toggleFollowUp = useServerFn(completeHomeNoteFollowUp);

  const today = useMemo(() => reportingDay(new Date()), []);
  const quick = useMemo(() => quickFollowUpDates(today), [today]);
  const defaultOwner = teamMemberFor(email)?.displayName || ACTION_OWNERS[0]?.name || "";

  const [note, setNote] = useState("");
  const [tagged, setTagged] = useState<EventActionPerson[]>([]);
  const [personQ, setPersonQ] = useState("");
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [fuTitle, setFuTitle] = useState("");
  const [fuDue, setFuDue] = useState("");
  const [fuOwner, setFuOwner] = useState(defaultOwner);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const editAction = useServerFn(editEventActionFn);
  const [editId, setEditId] = useState("");
  const [editText, setEditText] = useState("");
  const [editSaving, setEditSaving] = useState(false);

  async function saveEdit(item: EventTimelineItem) {
    const text = editText.trim();
    if (!text) { toast.error("A note can't be empty."); return; }
    if (text === item.note.trim()) { setEditId(""); return; }
    setEditSaving(true);
    try {
      const r = await editAction({ data: { eventUrid: event.urid, itemId: item.id, note: text, expectedNote: item.note } });
      if (r.event) onEventSaved?.(r.event);
      await qc.invalidateQueries({ queryKey: ["event-actions", event.urid] });
      void qc.invalidateQueries({ queryKey: ["my-actions"] });
      setEditId("");
      if (r.profileWarning) toast.warning(r.profileWarning);
      else toast.success("Note updated");
      void router.invalidate();
    } catch (err) {
      // Keep the box open with the typed text so nothing is lost.
      toast.error(`The note wasn't saved. ${(err as Error).message}`);
    } finally {
      setEditSaving(false);
    }
  }

  const actionsQ = useQuery({
    queryKey: ["event-actions", event.urid],
    queryFn: () => fetchActions({ data: { eventUrid: event.urid } }),
    staleTime: 30_000,
  });

  const eventAttendees = useMemo(
    () => attendees.filter((a) => a.eventUrid === event.urid),
    [attendees, event.urid],
  );

  const timeline = useMemo(
    () =>
      buildEventRegisterTimeline({
        eventUrid: event.urid,
        actions: actionsQ.data?.actions || [],
        activities: actionsQ.data?.activities || [],
        legacyNotes: event.notes,
        legacyActionsNeeded: event.actionsNeeded,
        undone: new Set(actionsQ.data?.undone || []),
      }),
    [event.urid, event.notes, event.actionsNeeded, actionsQ.data],
  );

  const personMatches = useMemo<Candidate[]>(() => {
    const needle = personQ.trim().toLowerCase();
    if (needle.length < 2) return [];
    const picked = new Set(tagged.map((p) => (p.email || p.name).toLowerCase()));
    const seen = new Set<string>();
    const pool: Candidate[] = [];
    const add = (c: Candidate) => {
      const key = (c.email || c.name).trim().toLowerCase();
      if (!key || seen.has(key) || picked.has(key)) return;
      seen.add(key);
      pool.push(c);
    };
    const contactByEmail = new Map(contacts.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c]));
    for (const a of eventAttendees) {
      const hit = a.email ? contactByEmail.get(a.email.toLowerCase()) : undefined;
      add({ name: a.name || hit?.name || a.email, email: a.email, company: hit?.company || "", kind: "Attendee" });
    }
    for (const c of contacts) add({ name: c.name, email: c.email, company: c.company, kind: "Network" });
    for (const t of prospects) add({ name: t.name, email: t.email, company: t.company, kind: "Prospect" });
    return pool.filter((c) => `${c.name} ${c.company} ${c.email}`.toLowerCase().includes(needle)).slice(0, 8);
  }, [personQ, tagged, eventAttendees, contacts, prospects]);

  const hasFollowUp = showFollowUp && (!!fuTitle.trim() || !!fuDue);
  const canSubmit = !saving && (!!note.trim() || !!fuTitle.trim()) && (!fuDue || !!fuTitle.trim());

  const submit = async () => {
    if (!note.trim() && !fuTitle.trim()) {
      toast.error("Enter what happened or add a follow-up.");
      return;
    }
    if (fuDue && !fuTitle.trim()) {
      toast.error("Add a follow-up title for the scheduled date.");
      return;
    }
    setSaving(true);
    try {
      const followUp = fuTitle.trim()
        ? { title: fuTitle.trim(), due: fuDue, owner: fuOwner || defaultOwner }
        : undefined;
      await logAction({
        data: { eventUrid: event.urid, note: note.trim(), people: tagged, ...(followUp ? { followUp } : {}) },
      });
      setNote("");
      setTagged([]);
      setPersonQ("");
      setFuTitle("");
      setFuDue("");
      setShowFollowUp(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["event-actions", event.urid] }),
        qc.invalidateQueries({ queryKey: ["my-actions"] }),
        qc.invalidateQueries({ queryKey: ["home-momentum"] }),
      ]);
      toast.success(followUp ? "Action logged and follow-up added to My Actions" : "Action logged");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save event action");
    } finally {
      setSaving(false);
    }
  };

  const setFollowUpResolved = async (item: EventTimelineItem, resolved: boolean) => {
    if (!item.followUpId) return;
    setBusyId(item.followUpId);
    try {
      const res = await toggleFollowUp({ data: { activityId: item.followUpId, resolved } });
      if (!res.success) throw new Error("Could not update follow-up status");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["event-actions", event.urid] }),
        qc.invalidateQueries({ queryKey: ["my-actions"] }),
        qc.invalidateQueries({ queryKey: ["home-momentum"] }),
      ]);
      toast.success(resolved ? "Follow-up completed" : "Follow-up reopened");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update follow-up");
    } finally {
      setBusyId("");
    }
  };

  const openVicForItem = (item?: EventTimelineItem) => {
    const text = formatEventContextText(event, eventAttendees, timeline);
    const sourcePeople = item ? item.people : tagged;
    const people = sourcePeople.map((p) => ({ name: p.name, email: p.email }));
    const focusCompany = sourcePeople[0]?.company || event.portcos[0] || event.partners[0] || undefined;
    if (item?.followUpId) {
      onActionWithVic({
        sourceKind: "followup",
        sourceId: item.followUpId,
        recordId: eventRecordId(event.urid),
        eventUrid: event.urid,
        followUpActivityId: item.followUpId,
        title: item.followUpTitle || `${event.name} follow-up`,
        text: [item.note, text].filter(Boolean).join("\n\n"),
        people,
        portcos: event.portcos,
        focusCompany,
      });
    } else {
      onActionWithVic({
        sourceKind: "event",
        sourceId: eventRecordId(event.urid),
        eventUrid: event.urid,
        title: event.name,
        text,
        people,
        portcos: event.portcos,
        focusCompany,
      });
    }
  };

  return (
    <section className="space-y-2.5 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">Actions Register ({timeline.length})</h3>
        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => openVicForItem()}>
          <Sparkles className="mr-1 h-3 w-3" />Action with V.I.C.
        </Button>
      </div>

      <div className="space-y-2 rounded-md border border-border bg-muted/20 p-2.5">
        <Textarea
          aria-label="What did I do?"
          rows={2}
          maxLength={4000}
          disabled={saving}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What did I do? Log an update, decision, or outreach…"
          className="min-h-[54px] bg-background text-xs md:text-xs"
        />

        <div className="space-y-1">
          {tagged.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {tagged.map((p) => (
                <Badge key={p.email || p.name} variant="secondary" className="gap-1 py-0.5 text-[10px] font-normal">
                  <span>{p.name}{p.company ? ` · ${p.company}` : ""}</span>
                  <button type="button" aria-label={`Remove ${p.name}`} onClick={() => setTagged((t) => t.filter((x) => (x.email || x.name) !== (p.email || p.name)))}>
                    <X className="h-2.5 w-2.5" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
          <div className="relative">
            <UserPlus className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Tag person (optional)"
              value={personQ}
              disabled={saving}
              onChange={(e) => setPersonQ(e.target.value)}
              placeholder="Tag Network CRM person or attendee (optional)…"
              className="h-7 bg-background pl-7 text-xs md:text-xs"
            />
            {personMatches.length > 0 && (
              <div className="absolute z-20 mt-1 max-h-44 w-full overflow-y-auto rounded-md border border-border bg-popover shadow-md">
                {personMatches.map((c) => (
                  <button
                    key={`${c.kind}:${c.email || c.name}`}
                    type="button"
                    onClick={() => {
                      setTagged((prev) => [...prev, { name: c.name, email: c.email, company: c.company }]);
                      setPersonQ("");
                    }}
                    className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-muted"
                  >
                    <span className="truncate">
                      <span className="font-medium">{c.name}</span>
                      {c.company && <span className="text-muted-foreground"> · {c.company}</span>}
                    </span>
                    <Badge variant="outline" className="h-4 shrink-0 px-1 text-[9px]">{c.kind}</Badge>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {showFollowUp ? (
          <div className="space-y-1.5 rounded border border-border/80 bg-background p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-foreground">Next follow-up (shows in My Actions → Events)</span>
              <button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => { setShowFollowUp(false); setFuTitle(""); setFuDue(""); }}>Remove</button>
            </div>
            <Input
              aria-label="Follow-up action"
              maxLength={300}
              disabled={saving}
              value={fuTitle}
              onChange={(e) => setFuTitle(e.target.value)}
              placeholder="e.g. Follow up on joint booth sponsorship"
              className="h-7 text-xs md:text-xs"
            />
            <div className="flex flex-wrap items-center gap-1">
              {quick.map((q) => (
                <Button key={q.label} type="button" size="sm" variant={fuDue === q.date ? "default" : "outline"} className="h-6 px-1.5 text-[10px]" disabled={saving} onClick={() => setFuDue(fuDue === q.date ? "" : q.date)}>
                  {q.label}
                </Button>
              ))}
              <Input aria-label="Follow-up due date" type="date" value={fuDue} disabled={saving} onChange={(e) => setFuDue(e.target.value)} className="h-6 w-[138px] px-1.5 text-[10px]" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground">Owner</span>
              <Select value={fuOwner || defaultOwner} onValueChange={setFuOwner}>
                <SelectTrigger aria-label="Follow-up owner" className="h-6 w-40 text-[11px]"><SelectValue /></SelectTrigger>
                <SelectContent>{ACTION_OWNERS.map((o) => <SelectItem key={o.name} value={o.name} className="text-xs">{o.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setShowFollowUp(true)} className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
            <CalendarPlus className="h-3 w-3" /> Add a follow-up to My Actions
          </button>
        )}

        <div className="flex items-center justify-end">
          <Button size="sm" className="h-7 text-xs" disabled={!canSubmit} onClick={() => void submit()}>
            {saving ? "Saving…" : hasFollowUp ? (note.trim() ? "Log & schedule" : "Add follow-up") : "Log action"}
          </Button>
        </div>
      </div>

      {actionsQ.isLoading && <p className="text-xs text-muted-foreground">Loading actions…</p>}
      {!actionsQ.isLoading && timeline.length === 0 && (
        <p className="text-xs text-muted-foreground">No actions logged yet.</p>
      )}
      <div className="space-y-1.5 max-h-72 overflow-y-auto">
        {timeline.map((item) => {
          const authorName = item.author ? (teamMemberFor(item.author)?.displayName || item.author) : "";
          const legacy = item.kind === "legacy-note" || item.kind === "legacy-action";
          // Entries logged here and the event's own notes can be edited; follow-up activity belongs to My Actions.
          const editable = !!item.note && (legacy || item.kind === "register");
          const editing = editId === item.id;
          const editedByName = item.editedBy ? (teamMemberFor(item.editedBy)?.displayName || item.editedBy) : "";
          return (
            <div key={item.id} className="space-y-1 rounded-md border border-border bg-card px-2.5 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-muted-foreground">
                <span className="font-medium text-foreground">
                  {legacy ? (item.kind === "legacy-action" ? "Migrated action needed" : "Migrated note") : (authorName || "Team")}
                </span>
                <span className="flex items-center gap-1.5">
                  {item.date && <span className="tabular-nums">{item.date}</span>}
                  {editable && !editing && (
                    <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[10px]" aria-label="Edit note" disabled={editSaving} onClick={() => { setEditId(item.id); setEditText(item.note); }}>
                      <Pencil className="mr-0.5 h-2.5 w-2.5" />Edit
                    </Button>
                  )}
                  {item.followUpId && (
                    <Badge variant={item.resolved ? "secondary" : "outline"} className="h-4 px-1 text-[9px]">
                      {item.resolved ? "Completed" : item.followUpDue ? `Due ${item.followUpDue}` : "Open follow-up"}
                    </Badge>
                  )}
                </span>
              </div>
              {editing ? (
                <div className="space-y-1.5">
                  <Textarea aria-label="Note text" autoFocus value={editText} maxLength={4000} rows={4} className="text-xs" disabled={editSaving} onChange={(ev) => setEditText(ev.target.value)} />
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={editSaving} onClick={() => setEditId("")}>Cancel</Button>
                    <Button size="sm" className="h-6 px-2 text-[11px]" disabled={editSaving || !editText.trim()} onClick={() => void saveEdit(item)}>{editSaving ? "Saving…" : "Save"}</Button>
                  </div>
                </div>
              ) : (
                item.note && <p className="whitespace-pre-wrap text-xs text-foreground">{item.note}</p>
              )}
              {item.editedAt && !editing && (
                <p className="text-[10px] text-muted-foreground">Edited{editedByName ? ` by ${editedByName}` : ""}, {item.editedAt.slice(0, 10)}</p>
              )}
              {item.followUpTitle && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 rounded bg-muted/40 px-2 py-1">
                  <span className={item.resolved ? "line-through text-muted-foreground" : "font-medium text-foreground"}>
                    Next: {item.followUpTitle}
                    {item.followUpOwner && <span className="font-normal text-muted-foreground"> · {teamMemberFor(item.followUpOwner)?.displayName || item.followUpOwner}</span>}
                  </span>
                  {item.followUpId && (
                    <span className="flex items-center gap-1">
                      {!item.resolved && (
                        <>
                          <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[10px]" onClick={() => openVicForItem(item)}>
                            <Sparkles className="mr-0.5 h-2.5 w-2.5" />V.I.C.
                          </Button>
                          <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[10px]" disabled={busyId === item.followUpId} onClick={() => void setFollowUpResolved(item, true)}>
                            <CheckCircle2 className="mr-0.5 h-2.5 w-2.5" />Done
                          </Button>
                        </>
                      )}
                      {item.resolved && (
                        <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[10px]" disabled={busyId === item.followUpId} onClick={() => void setFollowUpResolved(item, false)}>
                          <Undo2 className="mr-0.5 h-2.5 w-2.5" />Undo
                        </Button>
                      )}
                    </span>
                  )}
                </div>
              )}
              {item.people.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {item.people.map((p) => (
                    <Badge key={p.email || p.name} variant="outline" className="h-4 px-1.5 text-[9px] font-normal">
                      {p.name}{p.company ? ` · ${p.company}` : ""}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}