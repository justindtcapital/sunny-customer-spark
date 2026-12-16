// One-click "Mark complete" for an inbox item: registers it as reviewed with what
// is already known (company, existing suggested workstream, saved people) and
// never creates workstreams, contacts or follow-ups — those need the full review.
import type { NoteInboxItem, ReviewNoteInput } from "@/utils/notes-inbox.server";
import { meetingTitleDefaults } from "@/lib/review-tagging";

export function quickCompleteInput(
  item: NoteInboxItem, reviewer: string, kind: "notes" | "activity",
  opts: { workstreamGids?: Set<string>; partners?: string[] } = {},
): ReviewNoteInput {
  const link = item.link && item.link.status !== "ignored" && item.link.workstreamGid && opts.workstreamGids?.has(item.link.workstreamGid) ? item.link : null;
  const base: ReviewNoteInput = {
    recordId: item.recordId, reviewer, portco: item.portco || "",
    addPeople: [], skipContacts: [], followUps: [],
    linkContacts: item.people
      .filter((p) => !!p.email && (p.where === "Network" || p.where === "Prospecting"))
      .map((p) => ({ name: p.name, email: p.email, company: p.company, where: p.where })),
    ...(opts.partners?.length ? { partners: opts.partners } : {}),
  };
  if (kind === "activity") {
    const track = item.track || "BD";
    return { ...base, status: "confirmed", track, ...(link && track !== "News" ? { workstream: { action: "confirm" as const, gid: link.workstreamGid, name: link.workstreamName } } : {}) };
  }
  const defaults = meetingTitleDefaults(item.title);
  const network = item.track === "Network";
  const investor = defaults.folder === "investor" ? defaults.investor.trim() : "";
  const folder: NonNullable<ReviewNoteInput["folder"]> = investor ? "investor" : network ? "network" : defaults.folder === "investor" ? "portco" : defaults.folder;
  return {
    ...base, folder,
    ...(investor ? { investor } : {}),
    ...(network ? { track: "Network" } : {}),
    ...(item.track === "BD" || item.track === "GTM" ? { activityTracks: [item.track] } : {}),
    ...(link ? { workstream: { action: "confirm" as const, gid: link.workstreamGid, name: link.workstreamName } } : {}),
  };
}
