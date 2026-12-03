import type { ActionContext } from "@/components/actions/ActionComposer";
import type { HomeReminder } from "./home-momentum";
import type { Workstream } from "./workstream-parse";

export type PartnerCompletionTarget =
  | { kind: "workstream"; workstream: Workstream; context: ActionContext }
  | { kind: "followup"; reminder: HomeReminder; context: ActionContext }
  | { kind: "step"; context: ActionContext };

export function partnerCompletionKey(target: PartnerCompletionTarget): string {
  return target.kind === "workstream" ? target.workstream.gid : target.context.sourceId;
}

export function canCompletePartnerReminder(r: HomeReminder): boolean {
  return !!r.activityId || (r.source === "Network" && !!r.email && (!!r.originalNote || r.id.startsWith("flag:")));
}

/** Only the selected source is written; unsupported legacy reminders stay on their own page. */
export async function closePartnerReminder(r: HomeReminder, resolved: boolean, writes: {
  activity: (id: string, resolved: boolean) => Promise<boolean>;
  flag: (email: string) => Promise<boolean>;
  note: (email: string, original: string, date: string | undefined, resolved: boolean) => Promise<boolean>;
}): Promise<boolean> {
  if (r.activityId) return writes.activity(r.activityId, resolved);
  if (r.source !== "Network" || !r.email) return false;
  if (r.id.startsWith("flag:")) return resolved ? writes.flag(r.email) : false;
  return r.originalNote ? writes.note(r.email, r.originalNote, r.date, resolved) : false;
}

export function partnerCompletionReminder(target: PartnerCompletionTarget, actor: string): HomeReminder {
  if (target.kind === "followup") return target.reminder;
  return {
    id: target.context.sourceId, person: target.context.people.map((p) => p.name || p.email).join(", "),
    company: target.context.portcos.join(", "), owner: actor, due: "", source: "Notes",
    summary: target.context.title, people: target.context.people,
    ...(target.context.tracks ? { tracks: target.context.tracks } : {}),
    ...(target.context.workstreamGid ? { workstreamGid: target.context.workstreamGid } : {}),
  };
}