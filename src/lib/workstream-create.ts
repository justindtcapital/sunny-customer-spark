/**
 * Pure field-list, validation, and list-update helpers for creating a PortCo workstream.
 * Shared by the Add Workstream form and portco-store.server so client and server enforce the same rules.
 */
import { WORKSTREAM_FIELD_DEFS, storedOwner, storedValueFor, type PortcoFieldDef } from "./portco-fields-schema";
import { PROGRAM_FIELDS, type Workstream } from "./workstream-parse";

export type WorkstreamCreateSegment = "GTM" | "BD";

const FIELD_NAME_FOR_KEY: Partial<Record<keyof Workstream, string>> = {
  workstreamStatus: "Workstream Status",
  workstreamPriority: "Workstream Priority",
  category: "GTM Strategy Category",
  sellInStatus: "Sell-In Status",
  maturity: "Sell With Dell Status",
  gtmMaturity: "Sell With Dell Status",
  dellTargets: "Dell Targets",
  targets: "Dell Targets",
  dellStakeholders: "Dell Stakeholders",
  sageTapStatus: "SageTap Status",
};

export interface WorkstreamCreateField {
  label: string;
  fieldName: string;
  def: PortcoFieldDef;
}

/** Ordered editable fields for a new workstream (matches WorkstreamsPanel's EditView; stakeholders use StakeholderPicker). */
export function createWorkstreamFieldDefs(segment: WorkstreamCreateSegment): WorkstreamCreateField[] {
  const pairs: Array<[string, keyof Workstream]> = [
    ["Work stream status", "workstreamStatus"],
    ["Work stream priority", "workstreamPriority"],
    ...PROGRAM_FIELDS[segment].filter(([, k]) => k !== "dellStakeholders"),
  ];
  const out: WorkstreamCreateField[] = [];
  for (const [label, key] of pairs) {
    const fieldName = FIELD_NAME_FOR_KEY[key];
    const def = fieldName ? WORKSTREAM_FIELD_DEFS.find((d) => d.name === fieldName) : undefined;
    if (fieldName && def) out.push({ label, fieldName, def });
  }
  return out;
}

export interface WorkstreamCreateInput {
  segment: WorkstreamCreateSegment;
  name: string;
  owner?: string;
  notes?: string;
  fields?: Record<string, string | string[]>;
}

export type WorkstreamCreateValidation =
  | { ok: true; name: string; owner: string; notes: string; fields: Record<string, string> }
  | { ok: false; field: string; error: string };

/** Validate and normalize a new workstream before saving. Never mutates input. */
export function validateWorkstreamCreateDraft(input: WorkstreamCreateInput): WorkstreamCreateValidation {
  const name = (input.name || "").trim();
  if (!name) return { ok: false, field: "name", error: "Workstream name is required." };
  if (name.length > 200) return { ok: false, field: "name", error: "Workstream name must be 200 characters or fewer." };

  let owner = "";
  try {
    owner = input.owner ? storedOwner(input.owner) : "";
  } catch (e) {
    return { ok: false, field: "owner", error: e instanceof Error ? e.message : String(e) };
  }

  const notes = (input.notes || "").trim();
  if (notes.length > 20000) return { ok: false, field: "notes", error: "Detail notes must be 20,000 characters or fewer." };

  const fields: Record<string, string> = {};
  for (const [fieldName, raw] of Object.entries(input.fields || {})) {
    const def = WORKSTREAM_FIELD_DEFS.find((d) => d.name === fieldName);
    if (!def) return { ok: false, field: fieldName, error: `"${fieldName}" isn't a valid workstream field.` };
    try {
      const stored = storedValueFor(def, raw);
      if (stored) fields[fieldName] = stored;
    } catch (e) {
      return { ok: false, field: fieldName, error: e instanceof Error ? e.message : String(e) };
    }
  }

  return { ok: true, name, owner, notes, fields };
}

/** Insert or replace a workstream in a cached list without mutating the original array. */
export function upsertWorkstreamList(list: readonly Workstream[] | null, next: Workstream): Workstream[] {
  if (!list) return [next];
  return list.some((w) => w.gid === next.gid)
    ? list.map((w) => (w.gid === next.gid ? next : w))
    : [...list, next];
}

/** Remove a deleted workstream from a cached list without mutating the original array. */
export function removeWorkstreamFromList(list: readonly Workstream[] | null, gid: string): Workstream[] {
  if (!list) return [];
  return list.filter((w) => w.gid !== gid);
}