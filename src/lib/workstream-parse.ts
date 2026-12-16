/**
 * Asana subtask names follow a workstream convention:
 *   "MavenAGI -> GTM -> Pitch Evolution"
 *   "Savant -> BD -> Dell A/P"
 * Some are shorter ("BD -> Dell Services") or have no arrows at all.
 * This parser is pure so it can be unit tested.
 */

import type { WorkstreamFieldMeta } from "./asana-field-payload";

export type WorkstreamSegment = "BD" | "GTM" | "Other";

export interface ParsedWorkstreamName {
  /** Company token if the name led with one (may be empty). */
  company: string;
  segment: WorkstreamSegment;
  /** Human label for the workstream itself. */
  name: string;
}

function classify(token: string): WorkstreamSegment | null {
  const t = token.trim().toLowerCase();
  if (t === "bd" || t === "b/d" || t === "business development") return "BD";
  if (t === "gtm" || t === "go to market" || t === "go-to-market") return "GTM";
  return null;
}

export function parseWorkstreamName(raw: string, companyHint = ""): ParsedWorkstreamName {
  const parts = (raw || "")
    .split(/->|→|»/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return { company: companyHint, segment: "Other", name: (raw || "").trim() };

  let company = "";
  let segment: WorkstreamSegment = "Other";
  const rest: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const seg = classify(part);
    if (seg && segment === "Other") {
      segment = seg;
      continue;
    }
    if (
      i === 0 &&
      companyHint &&
      part.trim().toLowerCase() === companyHint.trim().toLowerCase()
    ) {
      company = part.trim();
      continue;
    }
    if (i === 0 && parts.length > 1 && !seg) {
      // Leading token before a segment marker is treated as the company.
      const nextIsSegment = classify(parts[1] || "") != null;
      if (nextIsSegment) {
        company = part.trim();
        continue;
      }
    }
    rest.push(part);
  }

  return {
    company: company || companyHint,
    segment,
    name: rest.join(" · ") || parts[parts.length - 1]!,
  };
}

export interface Workstream {
  gid: string;
  /** Lowercased portco key, matching fieldsByCompanyName. */
  companyKey: string;
  company: string;
  segment: WorkstreamSegment;
  name: string;
  rawName: string;
  status: string;
  workstreamStatus: string;
  workstreamPriority: string;
  category: string;
  sellInStatus: string;
  maturity: string;
  dellTargets: string;
  dellStakeholders: string;
  nextSteps: string;
  traction: string;
  /** BD program fields. */
  momentum: string;
  channel: string;
  targets: string;
  /** GTM program fields. */
  sageTapStatus: string;
  lastPitchReviewed: string;
  gtmMaturity: string;
  salesMaturity: string;
  notes: string;
  /** Every Asana custom field on the subtask, verbatim by field name. */
  fields: Record<string, string>;
  /** Asana field metadata keyed by Workstream property, for editing. */
  editable?: Partial<Record<keyof Workstream, WorkstreamFieldMeta>>;
  owner: string;
  completed: boolean;
  /** The DTC "No Success" classification: closed, but not because the work finished. */
  noSuccess?: boolean;
  lastActivity: string;
  createdAt?: string;
  completedAt?: string;
  url?: string;
}

/** Ordered program-view fields per segment: [label, key on Workstream]. */
export const PROGRAM_FIELDS: Record<WorkstreamSegment, Array<[string, keyof Workstream]>> = {
  BD: [
    ["Dell targets", "targets"],
    ["Stakeholders", "dellStakeholders"],
    ["Sell-in status", "sellInStatus"],
    ["Sell With Dell status", "maturity"],
  ],
  GTM: [
    ["SageTap status", "sageTapStatus"],
    ["Sell With Dell status", "gtmMaturity"],
    ["GTM category", "category"],
  ],
  Other: [
    ["Category", "category"],
  ],
};

/** Two or three most telling values for a collapsed row. */
export function summaryChips(w: Workstream): string[] {
  const vals =
    w.segment === "GTM"
      ? [w.sageTapStatus, w.gtmMaturity, w.category]
      : [w.sellInStatus, w.maturity, w.targets || w.dellTargets];
  return vals.map((v) => (v || "").trim()).filter(Boolean);
}

/** Shared bar values for both GTM and BD; task completion takes precedence. */
export function workstreamBarStatus(w: Pick<Workstream, "completed" | "workstreamStatus">): string {
  const status = (w.workstreamStatus || "").trim();
  return w.completed || /^(complete|completed)$/i.test(status) ? "Completed" : status || "Not set";
}

/** A chosen status closes the workstream only when it is exactly "Complete" — "Working to Complete" stays open. */
export function statusMarksComplete(status: string | string[]): boolean {
  return (Array.isArray(status) ? status : status.split(",")).some((s) => /^(complete|completed)$/i.test(s.trim()));
}

/** True only when the workstream is actually completed — "Working to Complete" is still active. */
export function isWorkstreamCompleted(w: Pick<Workstream, "completed" | "workstreamStatus">): boolean {
  return workstreamBarStatus(w) === "Completed";
}

export function initialsOf(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}
