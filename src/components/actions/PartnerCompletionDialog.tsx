import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { NextStepPanel } from "./NextStepPanel";
import { completeHomeNoteFollowUp } from "@/utils/home.functions";
import { clearContactFollowUpFlag, updateInteraction } from "@/utils/sheets.functions";
import { updateWorkstreamFn } from "@/utils/asana.functions";
import { completeActionFn, undoActionFn } from "@/utils/actions.functions";
import { patchWorkstreamCache } from "@/lib/use-workstreams";
import { canUndoCompletion, withRetry } from "@/lib/follow-up-completion";
import { closePartnerReminder, partnerCompletionReminder, type PartnerCompletionTarget } from "@/lib/partner-completion";
import type { HomeReminder } from "@/lib/home-momentum";

export function PartnerCompletionDialog({ target, actor, onClose, onCompleted, onReopened, onScheduled }: {
  target: PartnerCompletionTarget; actor: string; onClose: () => void;
  onCompleted: () => void; onReopened: () => void; onScheduled: (next: HomeReminder | null) => void;
}) {
  const completeNote = useServerFn(completeHomeNoteFollowUp);
  const clearFlag = useServerFn(clearContactFollowUpFlag);
  const updateNote = useServerFn(updateInteraction);
  const updateWorkstream = useServerFn(updateWorkstreamFn);
  const completeAction = useServerFn(completeActionFn);
  const undoAction = useServerFn(undoActionFn);
  const qc = useQueryClient();
  const started = useRef(false);
  const [status, setStatus] = useState<"saving" | "saved" | "undoing">("saving");
  const [error, setError] = useState("");
  const [actionId, setActionId] = useState("");
  const reminder = partnerCompletionReminder(target, actor);
  const markStale = () => {
    for (const key of ["my-actions", "home-momentum", "partner-actions", "partner", "partners"]) {
      void qc.invalidateQueries({ queryKey: [key], refetchType: "none" });
    }
  };
  const save = async (resolved: boolean) => {
    if (target.kind === "workstream") {
      const res = await updateWorkstream({ data: { gid: target.workstream.gid, changes: [], completed: resolved } });
      if (!res.ok) throw new Error(res.error);
      patchWorkstreamCache(res.workstream);
      return true;
    }
    if (target.kind === "followup") return closePartnerReminder(target.reminder, resolved, {
      activity: async (activityId, done) => (await completeNote({ data: { activityId, resolved: done } })).success,
      flag: async (email) => !!(await clearFlag({ data: { email } })).success,
      note: async (contactEmail, originalNote, date, done) => !!(await updateNote({ data: { contactEmail, originalNote, ...(date ? { date } : {}), resolved: done } })).success,
    });
    if (!resolved) return (await undoAction({ data: { actionId } })).ok;
    const ctx = target.context;
    const res = await completeAction({ data: { sourceKind: "note", sourceId: ctx.sourceId, subject: ctx.title, recipients: ctx.people, portcos: ctx.portcos, tracks: ctx.tracks || [], actor, mode: "log" } });
    setActionId(res.actionId);
    return res.ok;
  };
  const complete = async () => {
    setError(""); setStatus("saving");
    onCompleted();
    try {
      if (!await withRetry(() => save(true))) throw new Error("This action could not be found to complete.");
      markStale(); setStatus("saved");
    } catch (e) {
      onReopened(); setError(e instanceof Error ? e.message : "Couldn't complete this action.");
    }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void complete();
  }, []); // The dialog is keyed by source; complete exactly once on opening.
  const undo = async () => {
    setStatus("undoing");
    try {
      if (!await withRetry(() => save(false))) throw new Error("Couldn't reopen this action.");
      onReopened(); markStale(); onClose(); toast.success("Reopened");
    } catch (e) { setStatus("saved"); toast.error(e instanceof Error ? e.message : "Couldn't reopen this action."); }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && (error || (status !== "saving" && status !== "undoing"))) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>{target.context.title}</DialogTitle></DialogHeader>
      {error ? <div className="space-y-3"><p className="text-sm text-destructive">{error} Your action is back in the list.</p><Button onClick={() => void complete()}>Retry</Button><Button variant="ghost" onClick={onClose}>Close</Button></div> :
        <fieldset disabled={status !== "saved"} className="min-w-0">
          <NextStepPanel x={reminder} owner={actor} status={status} canUndo={target.kind === "workstream" || (target.kind === "followup" && canUndoCompletion(target.reminder))} onUndo={() => void undo()}
            onScheduled={(next) => { onScheduled(next); markStale(); }} onNext={status === "saved" ? onClose : undefined} />
        </fieldset>}
    </DialogContent>
  </Dialog>;
}