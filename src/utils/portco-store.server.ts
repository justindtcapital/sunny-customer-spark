/**
 * Venture Pulse storage for PortCo profiles and workstreams ("PortCo Profiles" and "Workstreams"
 * Sheets tabs). Replaces Asana as the source of truth: every write lands here, never in Asana.
 * Edits re-read the row fresh, refuse conflicting changes, write only changed cells and log them.
 */
import { TAB_NAMES, addHeaderColumns, appendSheetRows, colLetters, deleteSheetRow, ensureColumn, ensureTab, fetchSheetTab, updateSheetCells } from "./sheets.server";
import { planDescriptionSave, shownDescriptions, type PortcoDescriptions } from "@/lib/portco-descriptions";
import type { Workstream, WorkstreamSegment } from "@/lib/workstream-parse";
import type { FieldChange } from "@/lib/asana-field-payload";
import { PORTDEV_OPS } from "@/lib/portco-import";
import { SWD_STATUS_FIELD, normalizeSellWithDell, swdSync } from "@/lib/sell-with-dell-status";
import { SELL_IN_FIELD, sellInSync } from "@/lib/sell-in-status";
import type { StatusSync } from "@/lib/status-sync";
import { PROFILE_FIELD_DEFS, WORKSTREAM_FIELD_DEFS, cellChangesFromFieldChanges, fieldMeta, planRowEdit, storedOwner, type CellChange } from "@/lib/portco-fields-schema";
import { validateWorkstreamCreateDraft } from "@/lib/workstream-create";

export const PROFILES_TAB = "PortCo Profiles";
export const WORKSTREAMS_TAB = "Workstreams";
export const CHANGE_LOG_TAB = "PortCo Change Log";

export const PROFILE_HEADERS = ["PortCo URID", "Company", "Owner", ...PROFILE_FIELD_DEFS.map((d) => d.name), "Archived Fields", "Asana GID", "Updated At", "Updated By"];
export const WORKSTREAM_HEADERS = ["Workstream ID", "PortCo URID", "Company", "Segment", "Name", "Owner", "Completed", "Completed At", "Created At", "Due Date", "Notes", ...WORKSTREAM_FIELD_DEFS.map((d) => d.name), "Archived Fields", "Asana GID", "Asana Name", "Updated At", "Updated By"];
export const CHANGE_LOG_HEADERS = ["At", "By", "Kind", "Record ID", "Company", "Field", "Before", "After"];

/** Dell status fields stored on each workstream AND on its company profile, kept in sync. */
const SYNCED_STATUS: ReadonlyArray<{ field: string; sync: StatusSync }> = [
  { field: SWD_STATUS_FIELD, sync: swdSync },
  { field: SELL_IN_FIELD, sync: sellInSync },
];

interface SheetRow { row: number; cells: Record<string, string> }

function parseTab(rows: string[][]): { headers: string[]; items: SheetRow[] } {
  const headers = (rows[0] || []).map((h) => h.trim());
  const items = rows.slice(1).map((r, i) => ({ row: i + 2, cells: Object.fromEntries(headers.map((h, j) => [h, (r[j] ?? "").trim()])) }))
    .filter((x) => Object.values(x.cells).some(Boolean));
  return { headers, items };
}

function parseJson(cell: string): Record<string, string> {
  if (!cell) return {};
  try {
    const v = JSON.parse(cell);
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string")) as Record<string, string> : {};
  } catch {
    return {};
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();

async function logChanges(kind: "profile" | "workstream", id: string, company: string, by: string, changes: { field: string; before: string; after: string }[]) {
  if (!changes.length) return;
  await ensureTab(CHANGE_LOG_TAB, CHANGE_LOG_HEADERS);
  const at = nowIso();
  await appendSheetRows(CHANGE_LOG_TAB, changes.map((c) => [at, by, kind, id, company, c.field, c.before, c.after]), true);
}

async function writeCells(tab: string, headers: string[], row: number, values: Record<string, string>) {
  // A schema field added after the tab was created (e.g. "Dell Engagement Notes") gets its column
  // appended on first save; anything else missing is a real layout problem.
  const known = tab === WORKSTREAMS_TAB ? WORKSTREAM_HEADERS : tab === PROFILES_TAB ? PROFILE_HEADERS : [];
  const missing = Object.keys(values).filter((h) => !headers.includes(h));
  const unknown = missing.find((h) => !known.includes(h));
  if (unknown) throw new Error(`The "${tab}" tab is missing the "${unknown}" column.`);
  if (missing.length) {
    await addHeaderColumns(tab, headers.length, missing);
    headers.push(...missing);
  }
  const updates = Object.entries(values).map(([h, value]) => ({ range: `${colLetters(headers.indexOf(h))}${row}`, value }));
  await updateSheetCells(tab, updates, true);
}

// ─── PortCo profiles ────────────────────────────────────────────────

export interface PortcoProfile {
  row: number;
  urid: string;
  company: string;
  owner: string;
  fields: Record<string, string>;
  archived: Record<string, string>;
  updatedAt: string;
  updatedBy: string;
}

function toProfile(x: SheetRow): PortcoProfile {
  const fields: Record<string, string> = {};
  for (const d of PROFILE_FIELD_DEFS) if (x.cells[d.name]) fields[d.name] = x.cells[d.name]!;
  return { row: x.row, urid: x.cells["PortCo URID"] || "", company: x.cells["Company"] || "", owner: x.cells["Owner"] || "", fields, archived: parseJson(x.cells["Archived Fields"] || ""), updatedAt: x.cells["Updated At"] || "", updatedBy: x.cells["Updated By"] || "" };
}

async function profileRows(fresh: boolean) {
  const rows = await fetchSheetTab(PROFILES_TAB, fresh).catch((e) => {
    if (/Unable to parse range/i.test(String(e))) return [] as string[][];
    throw e;
  });
  const { headers, items } = parseTab(rows);
  // Guard: an old "Sell With Dell - Maturity" column or value still reads as "Sell With Dell Status".
  return normalizeSellWithDell(headers, items);
}

/** The company's workstream rows (PortCo URID first, else exact company name). */
function workstreamsOfCompany(items: SheetRow[], urid: string, company: string): SheetRow[] {
  const name = company.trim().toLowerCase();
  return items.filter((w) => (urid && w.cells["PortCo URID"] === urid) || (!!name && (w.cells["Company"] || "").trim().toLowerCase() === name));
}

export async function readProfiles(fresh = false): Promise<PortcoProfile[]> {
  const [{ items }, ws] = await Promise.all([profileRows(fresh), workstreamRows(fresh).catch(() => null)]);
  return items.map((x) => {
    const p = toProfile(x);
    if (!ws) return p;
    // Dell statuses show everything the company's workstreams carry, even if a sync was missed.
    const mine = workstreamsOfCompany(ws.items, p.urid, p.company);
    for (const { field, sync } of SYNCED_STATUS) {
      const value = sync.effectiveCompanyStatus(p.fields[field] || "", mine.map((w) => w.cells[field] || ""));
      if (value) p.fields[field] = value;
    }
    return p;
  }).filter((p) => p.company);
}

/** Same shape the Asana field map had: lowercased company name → kept profile values. */
export async function fetchPortcoProfileFields(fresh = false): Promise<Map<string, { name: string; fields: Record<string, string> }>> {
  const { buildPortfolioCompanies } = await import("./sheets.server");
  const [profiles, companies] = await Promise.all([readProfiles(fresh), buildPortfolioCompanies(fresh).catch(() => [])]);
  // A renamed PortCo keeps its profile: the URID wins over the name stored on the profile row.
  const nameByUrid = new Map(companies.filter((c) => c.urid).map((c) => [c.urid!, c.name]));
  const out = new Map<string, { name: string; fields: Record<string, string> }>();
  for (const p of profiles) {
    const name = (p.urid && nameByUrid.get(p.urid)) || p.company;
    out.set(name.trim().toLowerCase(), { name, fields: p.fields });
  }
  return out;
}

/** The profile row for one PortCo, read fresh; creates the row the first time. */
async function profileRowFor(input: { urid?: string; company: string }): Promise<{ headers: string[]; hit: SheetRow }> {
  await ensureTab(PROFILES_TAB, PROFILE_HEADERS);
  const { headers, items } = await profileRows(true);
  const key = input.company.trim().toLowerCase();
  const hit = items.find((x) => (input.urid && x.cells["PortCo URID"] === input.urid) || (x.cells["Company"] || "").toLowerCase() === key);
  if (hit) return { headers: headers.length ? headers : PROFILE_HEADERS, hit };
  const { buildPortfolioCompanies } = await import("./sheets.server");
  const co = (await buildPortfolioCompanies(true)).find((c) => (input.urid && c.urid === input.urid) || c.name.trim().toLowerCase() === key);
  if (!co) throw new Error(`"${input.company}" isn't a PortCo in Venture Pulse.`);
  // Existing tabs append new fields at the end; never shift cells to the latest schema order.
  await appendSheetRows(PROFILES_TAB, [(headers.length ? headers : PROFILE_HEADERS).map((h) => (h === "PortCo URID" ? co.urid || "" : h === "Company" ? co.name : ""))], true);
  const again = await profileRows(true);
  const created = again.items.find((x) => (x.cells["Company"] || "").toLowerCase() === co.name.trim().toLowerCase());
  if (!created) throw new Error("Couldn't create the profile row — try again.");
  return { headers: again.headers.length ? again.headers : PROFILE_HEADERS, hit: created };
}

/**
 * Save profile edits for one PortCo; creates its profile row the first time. A synced Dell status
 * edit (Sell With Dell / Sell-In) is checked against what the company shows (its value plus its
 * workstreams'), and statuses removed here are also removed from the workstreams that carry them.
 */
export async function saveProfileFields(input: { urid?: string; company: string; changes: CellChange[] }, by: string): Promise<PortcoProfile> {
  const { headers, hit } = await profileRowFor(input);
  const edited = SYNCED_STATUS.filter((s) => input.changes.some((c) => c.field === s.field));
  const ws = edited.length ? await workstreamRows(true) : null;
  const mine = ws ? workstreamsOfCompany(ws.items, hit.cells["PortCo URID"] || input.urid || "", hit.cells["Company"] || input.company) : [];
  const stored: Record<string, string> = {}, shown: Record<string, string> = {};
  for (const { field, sync } of edited) {
    stored[field] = hit.cells[field] || "";
    shown[field] = sync.effectiveCompanyStatus(stored[field], mine.map((w) => w.cells[field] || ""));
  }
  const syncFor = (field: string) => edited.find((s) => s.field === field)?.sync;
  // Synced statuses merge as a change (added/removed statuses) onto what the company shows now,
  // so a workstream saved since the editor opened never makes this a conflict or gets undone.
  const changes = input.changes.map((c) => {
    const sync = syncFor(c.field);
    return sync ? { field: c.field, original: shown[c.field]!, value: sync.applyStatusEdit(shown[c.field]!, c.original, c.value) } : c;
  });
  const plan = planRowEdit({ ...hit.cells, ...shown }, changes, PROFILE_FIELD_DEFS);
  for (const { field } of edited) {
    const p = plan.find((x) => x.field === field);
    if (p) p.before = stored[field]!;
    else if (shown[field] !== stored[field]) plan.push({ field, before: stored[field]!, after: shown[field]! });
  }
  if (plan.length) {
    await writeCells(PROFILES_TAB, headers, hit.row, { ...Object.fromEntries(plan.map((p) => [p.field, p.after])), "Updated At": nowIso(), "Updated By": by });
    await logChanges("profile", hit.cells["PortCo URID"] || hit.cells["Company"] || "", hit.cells["Company"] || "", by, plan);
  }
  for (const p of plan) hit.cells[p.field] = p.after;
  if (ws) {
    const at = nowIso();
    const edits: { w: SheetRow; field: string; before: string; after: string }[] = [];
    for (const { field, sync } of edited) {
      const p = plan.find((x) => x.field === field);
      if (!p) continue;
      const next = sync.workstreamStatusesAfterCompanyEdit(shown[field]!, p.after, mine.map((w) => w.cells[field] || ""));
      mine.forEach((w, i) => { const before = w.cells[field] || "", after = next[i] ?? ""; if (after !== before) edits.push({ w, field, before, after }); });
    }
    if (edits.length) {
      const col = (h: string) => { const i = ws.headers.indexOf(h); if (i < 0) throw new Error(`The "${WORKSTREAMS_TAB}" tab is missing the "${h}" column.`); return colLetters(i); };
      try {
        await updateSheetCells(WORKSTREAMS_TAB, edits.flatMap((e) => [
          { range: `${col(e.field)}${e.w.row}`, value: e.after },
          { range: `${col("Updated At")}${e.w.row}`, value: at },
          { range: `${col("Updated By")}${e.w.row}`, value: by },
        ]), true);
      } catch (e) {
        throw new Error(`Saved on the company, but its workstreams couldn't be updated (${e instanceof Error ? e.message : String(e)}) — save again to finish.`);
      }
      for (const e of edits) await logChanges("workstream", e.w.cells["Workstream ID"] || "", e.w.cells["Company"] || "", by, [{ field: e.field, before: e.before, after: e.after }]);
    }
  }
  return toProfile(hit);
}

/**
 * After a workstream's synced Dell statuses changed, update its company's copy: added statuses are
 * added, removed ones leave only when no other workstream of the company still has them.
 */
async function syncCompanyFromWorkstream(ws: SheetRow, others: SheetRow[], edits: { field: string; sync: StatusSync; before: string; after: string }[], by: string): Promise<void> {
  const company = ws.cells["Company"] || "";
  if (!edits.length || !company || company.toLowerCase() === PORTDEV_OPS.toLowerCase()) return;
  const urid = ws.cells["PortCo URID"] || "";
  const { headers, items } = await profileRows(true);
  const existing = items.find((x) => (urid && x.cells["PortCo URID"] === urid) || (x.cells["Company"] || "").toLowerCase() === company.toLowerCase());
  const next = edits.map((e) => ({ field: e.field, value: e.sync.companyStatusAfterWorkstreamEdit({ company: existing?.cells[e.field] || "", before: e.before, after: e.after, otherWorkstreams: others.map((w) => w.cells[e.field] || "") }) }))
    .filter((n) => n.value !== (existing?.cells[n.field] || ""));
  if (!next.length) return;
  const row = existing ? { headers: headers.length ? headers : PROFILE_HEADERS, hit: existing } : await profileRowFor({ urid, company });
  const log = next.map((n) => ({ field: n.field, before: row.hit.cells[n.field] || "", after: n.value }));
  await writeCells(PROFILES_TAB, row.headers, row.hit.row, { ...Object.fromEntries(next.map((n) => [n.field, n.value])), "Updated At": nowIso(), "Updated By": by });
  await logChanges("profile", row.hit.cells["PortCo URID"] || company, row.hit.cells["Company"] || company, by, log);
}

// ─── Workstreams ────────────────────────────────────────────────────

const FIELD_FOR: Array<[keyof Workstream, string]> = [
  ["workstreamStatus", "Workstream Status"], ["workstreamPriority", "Workstream Priority"],
  ["category", "GTM Strategy Category"], ["sellInStatus", "Sell-In Status"],
  ["maturity", SWD_STATUS_FIELD], ["gtmMaturity", SWD_STATUS_FIELD],
  ["dellTargets", "Dell Targets"], ["targets", "Dell Targets"],
  ["dellStakeholders", "Dell Stakeholders"], ["sageTapStatus", "SageTap Status"],
];

function toWorkstream(x: SheetRow): Workstream {
  const c = x.cells;
  const fields: Record<string, string> = {};
  for (const d of WORKSTREAM_FIELD_DEFS) if (c[d.name]) fields[d.name] = c[d.name]!;
  const editable: Workstream["editable"] = {};
  const value = (f: string) => c[f] || "";
  for (const [k, f] of FIELD_FOR) editable[k] = fieldMeta(WORKSTREAM_FIELD_DEFS.find((d) => d.name === f)!, value(f));
  const seg = (c["Segment"] || "").toUpperCase();
  const segment: WorkstreamSegment = seg === "BD" ? "BD" : seg === "GTM" ? "GTM" : "Other";
  const company = c["Company"] || "";
  const status = value("Workstream Status");
  return {
    gid: c["Workstream ID"] || "",
    companyKey: company.toLowerCase(),
    company,
    segment,
    name: c["Name"] || "",
    rawName: c["Name"] || "",
    status: "",
    workstreamStatus: status,
    workstreamPriority: value("Workstream Priority"),
    category: value("GTM Strategy Category"),
    sellInStatus: value("Sell-In Status"),
    maturity: value(SWD_STATUS_FIELD),
    dellTargets: value("Dell Targets"),
    dellStakeholders: value("Dell Stakeholders"),
    nextSteps: "",
    traction: "",
    momentum: "",
    channel: "",
    targets: value("Dell Targets"),
    sageTapStatus: value("SageTap Status"),
    lastPitchReviewed: "",
    gtmMaturity: value(SWD_STATUS_FIELD),
    salesMaturity: "",
    notes: c["Notes"] || "",
    fields,
    editable,
    owner: c["Owner"] || "",
    completed: /^true$/i.test(c["Completed"] || "") || /^(complete|completed)$/i.test(status),
    noSuccess: /^no success$/i.test(status),
    createdAt: c["Created At"] || "",
    completedAt: c["Completed At"] || "",
    lastActivity: (c["Updated At"] || c["Created At"] || "").slice(0, 10),
  };
}

async function workstreamRows(fresh: boolean) {
  const rows = await fetchSheetTab(WORKSTREAMS_TAB, fresh).catch((e) => {
    if (/Unable to parse range/i.test(String(e))) return [] as string[][];
    throw e;
  });
  const { headers, items } = parseTab(rows);
  // Guard: an old "Sell With Dell - Maturity" column or value still reads as "Sell With Dell Status".
  return normalizeSellWithDell(headers, items);
}

export async function readWorkstreams(fresh = false): Promise<Workstream[]> {
  return (await workstreamRows(fresh)).items.map(toWorkstream).filter((w) => w.gid && w.name);
}

/** Dropped Asana fields kept per workstream, for the table's column chooser. */
export async function readWorkstreamArchives(): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {};
  for (const x of (await workstreamRows(false)).items) {
    const a = parseJson(x.cells["Archived Fields"] || "");
    if (x.cells["Workstream ID"] && Object.keys(a).length) out[x.cells["Workstream ID"]] = a;
  }
  return out;
}

export interface WorkstreamUpdate {
  gid: string;
  changes: FieldChange[];
  completed?: boolean;
  title?: { original: string; value: string };
  owner?: { original: string; value: string };
  notes?: { original: string; value: string };
}

export async function updateWorkstream(input: WorkstreamUpdate, by: string): Promise<Workstream> {
  const { headers, items } = await workstreamRows(true);
  const hit = items.find((x) => x.cells["Workstream ID"] === input.gid);
  if (!hit) throw new Error("That workstream no longer exists — refresh and try again.");
  const cellChanges = cellChangesFromFieldChanges(input.changes);
  if (input.owner) cellChanges.push({ field: "Owner", original: input.owner.original, value: input.owner.value });
  const plan = planRowEdit(hit.cells, cellChanges, WORKSTREAM_FIELD_DEFS);
  const check = (field: string, edit?: { original: string; value: string }) => {
    if (!edit) return;
    const before = hit.cells[field] || "";
    if (before.trim() !== edit.original.trim()) throw new Error(`The workstream ${field.toLowerCase()} was changed by someone else — refresh and try again.`);
    const after = edit.value.trim();
    if (field === "Name" && !after) throw new Error("Workstream title cannot be empty.");
    if (after !== before.trim()) plan.push({ field, before, after });
  };
  check("Name", input.title);
  check("Notes", input.notes);
  if (typeof input.completed === "boolean") {
    const before = hit.cells["Completed"] || "FALSE";
    const after = input.completed ? "TRUE" : "FALSE";
    if (before.toUpperCase() !== after) {
      plan.push({ field: "Completed", before, after });
      plan.push({ field: "Completed At", before: hit.cells["Completed At"] || "", after: input.completed ? today() : "" });
    }
  }
  if (plan.length) {
    await writeCells(WORKSTREAMS_TAB, headers, hit.row, { ...Object.fromEntries(plan.map((p) => [p.field, p.after])), "Updated At": nowIso(), "Updated By": by });
    await logChanges("workstream", input.gid, hit.cells["Company"] || "", by, plan);
    for (const p of plan) hit.cells[p.field] = p.after;
    hit.cells["Updated At"] = nowIso();
    const synced = SYNCED_STATUS.flatMap(({ field, sync }) => plan.filter((p) => p.field === field).map((p) => ({ field, sync, before: p.before, after: p.after })));
    if (synced.length) {
      const others = workstreamsOfCompany(items, hit.cells["PortCo URID"] || "", hit.cells["Company"] || "").filter((w) => w !== hit);
      // The workstream is saved; a failed company update is repaired on read (the company shows its workstreams' statuses).
      await syncCompanyFromWorkstream(hit, others, synced, by).catch((e) => console.error("[portco-store] Dell status company sync failed", e));
    }
  }
  return toWorkstream(hit);
}

/** Create a workstream under a PortCo (or the team's PortDev Ops bucket). */
export async function createWorkstream(
  input: {
    company: string;
    urid?: string;
    segment: "GTM" | "BD";
    name: string;
    owner?: string;
    notes?: string;
    fields?: Record<string, string | string[]>;
  },
  by: string,
): Promise<Workstream> {
  const validated = validateWorkstreamCreateDraft(input);
  if (!validated.ok) throw new Error(validated.error);
  let company = input.company.trim();
  let urid = "";
  if (company.toLowerCase() !== PORTDEV_OPS.toLowerCase()) {
    const { buildPortfolioCompanies } = await import("./sheets.server");
    const match = (list: Awaited<ReturnType<typeof buildPortfolioCompanies>>) =>
      list.find((c) => (input.urid && c.urid === input.urid) || c.name.trim().toLowerCase() === company.toLowerCase());
    const co = match(await buildPortfolioCompanies()) ?? match(await buildPortfolioCompanies(true));
    if (!co) throw new Error(`"${company}" isn't a PortCo in Venture Pulse.`);
    company = co.name;
    urid = co.urid || "";
  } else company = PORTDEV_OPS;
  await ensureTab(WORKSTREAMS_TAB, WORKSTREAM_HEADERS);
  const { headers, items } = await workstreamRows(true);
  const activeHeaders = headers.length ? [...headers] : [...WORKSTREAM_HEADERS];
  const id = `ws-${crypto.randomUUID()}`;
  const at = nowIso();
  const status = validated.fields["Workstream Status"] || "";
  const isDone = /^(complete|completed)$/i.test(status);
  const cells: Record<string, string> = {
    "Workstream ID": id,
    "PortCo URID": urid,
    Company: company,
    Segment: input.segment,
    Name: validated.name,
    Owner: validated.owner,
    Completed: isDone ? "TRUE" : "FALSE",
    ...(isDone ? { "Completed At": today() } : {}),
    "Created At": today(),
    Notes: validated.notes,
    ...validated.fields,
    "Updated At": at,
    "Updated By": by,
  };
  const missing = Object.keys(cells).filter((h) => cells[h] && !activeHeaders.includes(h) && WORKSTREAM_HEADERS.includes(h));
  if (missing.length) {
    await addHeaderColumns(WORKSTREAMS_TAB, activeHeaders.length, missing);
    activeHeaders.push(...missing);
  }
  await appendSheetRows(WORKSTREAMS_TAB, [activeHeaders.map((h) => cells[h] ?? "")], true);
  await logChanges("workstream", id, company, by, [{ field: "Created", before: "", after: `${input.segment} · ${validated.name}` }]);
  const synced = SYNCED_STATUS
    .filter(({ field }) => !!validated.fields[field])
    .map(({ field, sync }) => ({ field, sync, before: "", after: validated.fields[field]! }));
  if (synced.length) {
    const others = workstreamsOfCompany(items, urid, company);
    await syncCompanyFromWorkstream({ row: 0, cells }, others, synced, by).catch((e) => console.error("[portco-store] Dell status company sync failed", e));
  }
  return toWorkstream({ row: 0, cells });
}

export interface DeletedWorkstream {
  gid: string;
  company: string;
  name: string;
  segment: string;
  hadDellStatus: boolean;
}

/** Permanently deletes one workstream row after a fresh identity check, logs it, and re-syncs Dell statuses. */
export async function deleteWorkstream(gid: string, by: string): Promise<DeletedWorkstream> {
  const id = gid.trim();
  if (!id) throw new Error("Workstream ID is required.");
  const { items } = await workstreamRows(true);
  const hit = items.find((x) => x.cells["Workstream ID"] === id);
  if (!hit) throw new Error("That workstream no longer exists — refresh and try again.");
  const company = hit.cells["Company"] || "";
  const name = hit.cells["Name"] || "";
  const segment = hit.cells["Segment"] || "";
  await deleteSheetRow(WORKSTREAMS_TAB, hit.row);
  await logChanges("workstream", id, company, by, [
    { field: "Deleted", before: `${segment} · ${name}`, after: "" },
  ]);
  const synced = SYNCED_STATUS
    .filter(({ field }) => !!(hit.cells[field] || "").trim())
    .map(({ field, sync }) => ({ field, sync, before: hit.cells[field] || "", after: "" }));
  if (synced.length) {
    const others = workstreamsOfCompany(items, hit.cells["PortCo URID"] || "", company).filter((w) => w !== hit);
    await syncCompanyFromWorkstream(hit, others, synced, by).catch((e) =>
      console.error("[portco-store] Dell status company sync failed after delete", e),
    );
  }
  return { gid: id, company, name, segment, hadDellStatus: synced.length > 0 };
}

// ─── PortCo tagline + description ───────────────────────────────────
/**
 * Save the two human-authored description fields on the Portfolio Companies row.
 * Fresh read, URID-first, refuses a conflicting edit, writes only these cells, logs the
 * change, then copies the tagline to the Drive PortCo List.
 */
export async function savePortcoDescriptions(
  entry: { urid?: string; name: string; tagline: string; description: string; expected: PortcoDescriptions },
  by: string,
): Promise<{ tagline: string; description: string; syncError?: string }> {
  const tab = TAB_NAMES.portfolio;
  await ensureColumn(tab, "Short Tagline");
  await ensureColumn(tab, "Long Description");
  const rows = await fetchSheetTab(tab, true);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const at = (h: string) => headers.indexOf(h);
  const [uridIdx, nameIdx, tagIdx, longIdx, oldIdx] = [at("urid"), at("company name"), at("short tagline"), at("long description"), at("summary")];
  if (nameIdx < 0 || tagIdx < 0 || longIdx < 0) throw new Error("The Portfolio Companies tab is missing its description columns.");
  const wantUrid = (entry.urid || "").trim().toLowerCase();
  const wantName = entry.name.trim().toLowerCase();
  const hits = rows.flatMap((r, i) => {
    if (i === 0) return [];
    if (wantUrid) return uridIdx >= 0 && (r[uridIdx] || "").trim().toLowerCase() === wantUrid ? [i] : [];
    return (r[nameIdx] || "").trim().toLowerCase() === wantName ? [i] : [];
  });
  const index = hits[0];
  if (hits.length !== 1 || index === undefined) throw new Error(`Could not find exactly one saved company for ${entry.name}. Reload and try again.`);
  const row = rows[index] || [];
  const current = shownDescriptions(row[tagIdx], row[longIdx], oldIdx >= 0 ? row[oldIdx] : "");
  const plan = planDescriptionSave(current, entry.expected, entry);
  if (!plan.ok) throw new Error(plan.error);
  const next = { tagline: plan.changes.find((c) => c.field === "Short Tagline")?.after ?? current.tagline, description: plan.changes.find((c) => c.field === "Long Description")?.after ?? current.description };
  if (!plan.changes.length) return next;
  const updates = [
    { range: `${colLetters(tagIdx)}${index + 1}`, value: next.tagline },
    { range: `${colLetters(longIdx)}${index + 1}`, value: next.description },
  ];
  // The old single summary is retired once either new field is saved, so it can never reappear.
  if (oldIdx >= 0 && (row[oldIdx] || "").trim()) updates.push({ range: `${colLetters(oldIdx)}${index + 1}`, value: "" });
  await updateSheetCells(tab, updates, true);
  const urid = uridIdx >= 0 ? (row[uridIdx] || "").trim() : "";
  const company = (row[nameIdx] || entry.name).trim();
  await logChanges("profile", urid || company, company, by, plan.changes);
  const { mirrorPortco } = await import("./portco-list.server");
  return { ...next, ...await mirrorPortco({ name: company, description: next.tagline, ...(urid ? { urid } : {}) }) };
}
