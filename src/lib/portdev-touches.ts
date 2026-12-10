// Pure rules for which saved records count as go-to-market / business
// development activity on dashboards, and which track an action inherits.

import type { AsanaActivity } from "@/lib/types";

export type ActivityTrack = "BD" | "GTM";

export interface HarvestRow {
  activityId: string;
  recordId: string;
  date: string;
  track: string;
  type: string;
  title: string;
  portco: string;
  person: string;
  owner: string;
  summary: string;
  sourceUrl: string;
  /** Introductions only: "Name @ Company; Name @ Company". */
  introducedTo?: string;
}

export interface IntroducedTo { name: string; company: string }

/** Reads the "Introduced To" cell: "Ben Cooper @ Revantage; JLL" (a lone value with no "@" is a person's name). */
export function parseIntroducedTo(cell: string | undefined): IntroducedTo[] {
  return (cell || "").split(";").map((part) => {
    const [name = "", ...rest] = part.split("@");
    return { name: name.trim(), company: rest.join("@").trim() };
  }).filter((t) => t.name || t.company);
}

export function formatIntroducedTo(list: readonly IntroducedTo[] | undefined): string {
  return (list || []).filter((t) => t.name.trim() || t.company.trim()).map((t) => `${t.name.trim()} @ ${t.company.trim()}`.trim()).join("; ");
}

export interface HarvestRecordInfo {
  sourceType: string;
  sourceId: string;
  title: string;
  date: string;
}

const isTrack = (t: string): t is ActivityTrack => t === "BD" || t === "GTM";
const NOTE_SOURCES = new Set(["granola", "drive-doc", "upload"]);

/** YYYY-MM-DD from an ISO-ish value or a spreadsheet day serial ("" when unreadable). */
export function activityDay(raw: string): string {
  const v = (raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (/^\d{5}(\.\d+)?$/.test(v)) {
    const ms = Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "";
}

/**
 * The track an action should carry when nobody picked one, strongest evidence first:
 * the linked workstream, then the track a teammate chose when reviewing the source
 * note, then the tracking mailbox the source email arrived through.
 */
export function inferActionTracks(evidence: {
  workstreamSegment?: string | undefined;
  reviewTracks?: readonly string[] | undefined;
  sourceType?: string | undefined;
  priorTrack?: string | undefined;
}): ActivityTrack[] {
  if (evidence.workstreamSegment && isTrack(evidence.workstreamSegment)) return [evidence.workstreamSegment];
  const reviewed = (evidence.reviewTracks || []).filter(isTrack);
  if (reviewed.length) return [...new Set(reviewed)];
  if (evidence.priorTrack && isTrack(evidence.priorTrack)) return [evidence.priorTrack];
  if (evidence.sourceType === "gmail-bd") return ["BD"];
  if (evidence.sourceType === "gmail-gtm") return ["GTM"];
  return [];
}

/**
 * Saved Venture Pulse records as BD/GTM activity. Scheduled reminders never count
 * (only completed actions do), unconfirmed alias email never counts, and a meeting
 * note counts once per track however many items were extracted from it.
 */
export function harvestedTouches(
  rows: readonly HarvestRow[],
  opts: {
    recordOf: (recordId: string) => HarvestRecordInfo | undefined;
    reviewTracksOf: (recordId: string) => readonly string[] | undefined;
    registered: (row: HarvestRow) => boolean;
  },
): AsanaActivity[] {
  const out: AsanaActivity[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.track === "Follow-up") continue;
    const isAction = row.activityId.startsWith("action:");
    if (row.type === "follow-up" && !isAction) continue;
    if (!opts.registered(row)) continue;
    const reviewed = isAction ? [] : (opts.reviewTracksOf(row.recordId) || []).filter(isTrack);
    const tracks: ActivityTrack[] = reviewed.length ? [...new Set(reviewed)] : isTrack(row.track) ? [row.track] : [];
    if (!tracks.length) continue;
    const rec = opts.recordOf(row.recordId);
    const date = activityDay(row.date) || activityDay(rec?.date || "");
    const isNote = !!rec && NOTE_SOURCES.has(rec.sourceType);
    for (const track of tracks) {
      const key = isAction ? row.activityId : `${row.recordId}|${track}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Reuse the older log's ids where one exists so the same item is not counted twice.
      const gid = isAction
        ? `kb-${row.activityId}`
        : row.recordId.startsWith("asana-")
          ? row.recordId.slice("asana-".length)
          : rec?.sourceType.startsWith("gmail-")
            ? `gmail-${rec.sourceId}`
            : `kb-${row.recordId}:${track}`;
      out.push({
        gid,
        track,
        name: (isNote ? rec?.title : "") || row.title || rec?.title || "",
        completed: true,
        ...(date ? { date } : {}),
        ...(row.type ? { type: row.type } : {}),
        ...(row.owner ? { owner: row.owner } : {}),
        ...(row.portco ? { company: row.portco } : {}),
        ...(row.person ? { person: row.person } : {}),
        ...(row.summary ? { notes: row.summary.slice(0, 600) } : {}),
        ...(row.sourceUrl ? { url: row.sourceUrl } : {}),
      });
    }
  }
  return out;
}

export interface RecordedIntroduction {
  /** YYYY-MM-DD */
  date: string;
  title: string;
  /** Outside person the companies were introduced to; "" when the record names nobody outside the team. */
  person: string;
  /** That person's company (or the company alone when no person is named), when the record states it. */
  company?: string;
  companies: string[];
  /** What the record says about the introduction. */
  note?: string;
}

/**
 * Introductions captured in reviewed notes and tracking email: items typed as an
 * introduction (not reminders or completed actions) that name a company. One entry
 * per outside person named (teammates are not network people; one entry when nobody
 * outside is named), so the count is each company introduced to each person.
 * Unconfirmed alias email never counts.
 */
export function recordedIntroductions(
  rows: readonly HarvestRow[],
  opts: {
    recordOf: (recordId: string) => HarvestRecordInfo | undefined;
    registered: (row: HarvestRow) => boolean;
    isTeammate?: (name: string) => boolean;
    /** True when a title names a teammate, e.g. "Shane Earley Introduction". */
    namesTeammate?: (title: string) => boolean;
  },
): RecordedIntroduction[] {
  const out: RecordedIntroduction[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.track === "Follow-up" || row.type === "follow-up" || row.activityId.startsWith("action:")) continue;
    if (!/intro/i.test(row.type)) continue;
    if (!opts.registered(row)) continue;
    const date = activityDay(row.date) || activityDay(opts.recordOf(row.recordId)?.date || "");
    if (!date) continue;
    // Who the company was introduced to, as captured; otherwise the outside people the item names.
    const captured = parseIntroducedTo(row.introducedTo).filter((t) => !t.name || !opts.isTeammate?.(t.name));
    const outside: IntroducedTo[] = captured.length ? captured : touchCompanies(row.person).filter((p) => !opts.isTeammate?.(p)).map((name) => ({ name, company: "" }));
    // A teammate being introduced to someone is not a portfolio company introduction.
    if (!outside.length && opts.namesTeammate?.(row.title)) continue;
    const note = row.summary.replace(/\s+/g, " ").trim().slice(0, 240);
    for (const to of outside.length ? outside : [{ name: "", company: "" }]) {
      const person = to.name;
      const who = (to.name || to.company).toLowerCase();
      const companies = touchCompanies(row.portco).filter((c) => {
        const any = `${row.recordId}|${c.toLowerCase()}`;
        const key = `${any}|${who}`;
        // An item naming nobody outside adds nothing once that company is already counted for this source.
        if (seen.has(key) || (!who && seen.has(any))) return false;
        seen.add(key);
        seen.add(any);
        return true;
      });
      if (companies.length) out.push({ date, title: row.title, person, ...(to.company ? { company: to.company } : {}), companies, ...(note ? { note } : {}) });
    }
  }
  return out;
}

const sameItemKey = (a: AsanaActivity) => `${a.track}|${a.date || ""}|${a.name.trim().toLowerCase()}`;

/** The older BD/GTM log plus saved records, each item once (older log wins). */
export function mergeTouches(legacy: readonly AsanaActivity[], harvested: readonly AsanaActivity[]): AsanaActivity[] {
  const gids = new Set(legacy.map((a) => a.gid));
  const items = new Set(legacy.map(sameItemKey));
  const out = [...legacy];
  for (const a of harvested) {
    if (gids.has(a.gid) || items.has(sameItemKey(a))) continue;
    gids.add(a.gid);
    items.add(sameItemKey(a));
    out.push(a);
  }
  return out.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

/** Company names on an activity ("A, B" is two companies). */
export function touchCompanies(company: string | undefined): string[] {
  return (company || "").split(/\s*[,;]\s*/).map((c) => c.trim()).filter(Boolean);
}
