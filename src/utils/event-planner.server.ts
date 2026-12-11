// Event Planner storage — the shared "Event Tracker" spreadsheet is the event
// database. VP-managed rows live in the "Events DB" tab (seeded once from the
// FY tabs, which stay untouched); attendance lives in "Event Attendees".
import { getAccessToken, sheetsFetch, colLetters, buildPortfolioCompanies } from "./sheets.server";
import { readThroughMirror } from "./sheet-mirror.server";
import { canonicalEventPortcos } from "@/lib/event-portcos";
import { canonicalOwnerName } from "@/lib/user-ownership";
import {
  asanaSubcategory,
  mapTrackerCategory,
  mapTrackerStatus,
  normalizeSector,
  parseTrackerDate,
  isIsoDate,
  planAsanaEnrichment,
  trackerYearFor,
  splitList,
  categoryOfSubcategory,
  canonicalSubcategory,
  canonicalDtcStatus,
  nextPartnerColor,
  planBriefingPartnerTags,
  BRIEFINGS,
  PARTNER_ROWS,
  type PlannerPartnerCategory,
  duplicateKey,
  type PlannerAttendee,
  type PlannerEvent,
  type PlannerStatus,
} from "@/lib/event-planner";
import type { AsanaEvent } from "@/lib/types";
import { suppliedFieldsMatch } from "@/lib/import-dedupe";
import type { BulkOutcome } from "@/lib/bulk-operation";
import { newLinksOnly, type HistoryLink } from "@/lib/event-history";
import { planAttendeeWrites, resolveTrackerEvent, trackerPickerEvents } from "@/lib/event-people";
import { collapseEventActionRows, sanitizeTaggedPeople, type EventActionEntry } from "@/lib/event-actions";

const DEFAULT_TRACKER_ID = "1awv_VNFHvndOfu4DnyrM4PnMPb65UOms-sJym7AlG0M";
export const EVENTS_TAB = "Events DB";
export const ATTENDEES_TAB = "Event Attendees";
export const EVENT_ACTIONS_TAB = "Event Actions";
export const EVENT_ACTION_HEADERS = [
  "Action ID", "Event URID", "Event Name", "Date", "Author", "Note", "Tagged People",
  "FollowUp ID", "FollowUp Title", "FollowUp Due", "FollowUp Owner", "Created At",
  "Edited By", "Edited At",
];

export const EVENT_HEADERS = [
  "URID", "Name", "Start", "End", "Location", "Category", "Subcategory", "Status",
  "Sectors", "PortCos", "Partners", "Owner", "Format", "Website", "Luma URL",
  "Source", "Source Ref", "Asana GID", "Network Count", "Notes", "Actions Needed",
  "Event Contact", "Created By", "Created", "Updated", "DTC Status", "Landscape URL", "Target Attendees",
];
export const ATTENDEE_HEADERS = ["Event URID", "Name", "Email", "Kind", "Status", "Date"];

function sheetId(): string {
  return process.env["EVENT_TRACKER_SHEET_ID"] || DEFAULT_TRACKER_ID;
}
function base(): string {
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId())}`;
}

const cache = new Map<string, { at: number; rows: string[][] }>();
const TTL = 30_000;

async function readTab(tab: string, fresh = false): Promise<string[][]> {
  const c = cache.get(tab);
  if (!fresh && c && Date.now() - c.at < TTL) return c.rows;
  // Served from the database copy of the tracker when it is current (sheet-mirror.server).
  const { rows } = await readThroughMirror(sheetId(), tab, fresh, async () => {
    const token = await getAccessToken();
    const res = await sheetsFetch(`${base()}/values/${encodeURIComponent(tab + "!A1:AZ5000")}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`Event tracker read failed for "${tab}" [${res.status}]: ${await res.text()}`);
    return ((await res.json()) as { values?: string[][] }).values || [];
  });
  cache.set(tab, { at: Date.now(), rows });
  return rows;
}

async function listTabs(): Promise<string[]> {
  const token = await getAccessToken();
  const res = await sheetsFetch(`${base()}?fields=sheets.properties.title`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Event tracker metadata failed [${res.status}]: ${await res.text()}`);
  const j = (await res.json()) as { sheets?: { properties: { title: string } }[] };
  return (j.sheets || []).map((s) => s.properties.title);
}

async function ensureTab(tab: string, headers: string[]): Promise<void> {
  const tabs = await listTabs();
  const token = await getAccessToken();
  if (!tabs.includes(tab)) {
    const res = await sheetsFetch(`${base()}:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }),
    });
    if (!res.ok) throw new Error(`Could not create tab "${tab}": ${await res.text()}`);
  }
  const rows = await readTab(tab, true);
  if ((rows[0] || []).length < headers.length) await writeRange(tab, 1, 0, [headers]);
}

async function writeRange(tab: string, row1: number, col0: number, values: string[][]): Promise<void> {
  const token = await getAccessToken();
  const range = `${tab}!${colLetters(col0)}${row1}`;
  const res = await sheetsFetch(`${base()}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values }),
  });
  if (!res.ok) throw new Error(`Event tracker write failed [${res.status}]: ${await res.text()}`);
  cache.delete(tab);
}

async function appendRows(tab: string, rows: string[][]): Promise<void> {
  if (!rows.length) return;
  const token = await getAccessToken();
  const res = await sheetsFetch(
    `${base()}/values/${encodeURIComponent(tab + "!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ values: rows }),
    },
  );
  if (!res.ok) throw new Error(`Event tracker append failed [${res.status}]: ${await res.text()}`);
  cache.delete(tab);
}

// ── Row <-> object ───────────────────────────────────────────────
/** Official Portfolio Companies names — every saved event PortCo tag uses one of these spellings. */
export async function officialPortcoNames(fresh = false): Promise<string[]> {
  return [...new Set((await buildPortfolioCompanies(fresh)).map((c) => c.name.trim()).filter(Boolean))];
}

function toRow(e: PlannerEvent, created: string, official: string[]): string[] {
  return [
    e.urid, e.name, e.start, e.end, e.location, e.category, e.subcategory, e.status,
    e.sectors.join("; "), canonicalEventPortcos(e.portcos, official).portcos.join("; "), e.partners.join("; "), e.owner, e.format,
    e.website, e.lumaUrl, e.source, e.sourceRef, e.asanaGid, String(e.networkCount || ""),
    e.notes, e.actionsNeeded, e.eventContact, e.createdBy, created, e.updated, e.dtcStatus || "", e.landscapeUrl || "",
    String(e.targetAttendees || ""),
  ];
}

function fromRow(r: string[], idx: Record<string, number>): PlannerEvent {
  const g = (h: string) => (r[idx[h]] ?? "").toString().trim();
  const status = g("Status") as PlannerStatus;
  return {
    urid: g("URID"), name: g("Name"), start: g("Start"), end: g("End") || g("Start"),
    location: g("Location"), category: categoryOfSubcategory(g("Subcategory"), g("Category")),
    subcategory: canonicalSubcategory(g("Subcategory")),
    status: (["Confirmed", "Potential", "Declined"] as const).includes(status) ? status : "Potential",
    sectors: splitList(g("Sectors")), portcos: splitList(g("PortCos")), partners: splitList(g("Partners")),
    owner: canonicalOwnerName(g("Owner")), format: g("Format"), website: g("Website"), lumaUrl: g("Luma URL"),
    landscapeUrl: g("Landscape URL"),
    source: g("Source"), sourceRef: g("Source Ref"), asanaGid: g("Asana GID"),
    networkCount: Number(g("Network Count")) || 0, targetAttendees: Math.max(0, Number(g("Target Attendees")) || 0),
    notes: g("Notes"), actionsNeeded: g("Actions Needed"),
    eventContact: g("Event Contact"), createdBy: g("Created By"), updated: g("Updated"), dtcStatus: canonicalDtcStatus(g("DTC Status")) || g("DTC Status"),
  };
}

function headerIndex(rows: string[][]): Record<string, number> {
  const idx: Record<string, number> = {};
  (rows[0] || []).forEach((h, i) => (idx[(h || "").trim()] = i));
  return idx;
}

export async function readPlannerEvents(fresh = false): Promise<PlannerEvent[]> {
  const rows = await readTab(EVENTS_TAB, fresh);
  const idx = headerIndex(rows);
  return rows.slice(1).filter((r) => (r[idx["URID"]] || "").trim()).map((r) => fromRow(r, idx));
}

/**
 * The Event Tracker name for a picked/typed event (own name or a merged older name).
 * Unknown names are rejected so people are only ever tagged to real tracker events.
 * Retries with a fresh read because other Worker instances may hold a stale list.
 */
export async function canonicalTrackerEventName(name: string): Promise<string> {
  const trimmed = (name || "").trim();
  if (!trimmed) return "";
  const hit = resolveTrackerEvent(trimmed, trackerPickerEvents(await readPlannerEvents()))
    || resolveTrackerEvent(trimmed, trackerPickerEvents(await readPlannerEvents(true)));
  if (!hit) throw new Error(`"${trimmed}" isn't an event in the Event Tracker. Pick an event from the list, or choose "Not event-related".`);
  return hit.name;
}

export async function readAttendees(fresh = false): Promise<PlannerAttendee[]> {
  const rows = await readTab(ATTENDEES_TAB, fresh).catch(() => [] as string[][]);
  return rows.slice(1).filter((r) => r[0]).map((r) => ({
    eventUrid: r[0] || "", name: r[1] || "", email: r[2] || "", kind: r[3] || "", status: r[4] || "", date: r[5] || "",
  }));
}

export function blankEvent(): PlannerEvent {
  return {
    urid: crypto.randomUUID(), name: "", start: "", end: "", location: "", category: "Unassigned",
    subcategory: "Unassigned", status: "Potential", sectors: [], portcos: [], partners: [], owner: "",
    format: "", website: "", lumaUrl: "", landscapeUrl: "", source: "Manual", sourceRef: "", asanaGid: "", networkCount: 0, targetAttendees: 0,
    notes: "", actionsNeeded: "", eventContact: "", createdBy: "", updated: "", dtcStatus: "",
  };
}

function clean(e: Partial<PlannerEvent>, by: string): PlannerEvent {
  const b = { ...blankEvent(), ...e };
  b.name = b.name.trim();
  b.end = b.end && b.end >= b.start ? b.end : b.start;
  b.subcategory = canonicalSubcategory(b.subcategory);
  b.category = categoryOfSubcategory(b.subcategory, b.category);
  b.sectors = [...new Set(b.sectors.map(normalizeSector).filter(Boolean))];
  b.owner = canonicalOwnerName(b.owner);
  b.targetAttendees = Math.max(0, Math.round(Number(b.targetAttendees) || 0));
  b.createdBy = b.createdBy || by;
  b.updated = new Date().toISOString();
  return b;
}

/** Add events, skipping (name, start) duplicates already in the DB. */
export async function addPlannerEvents(
  inputs: Partial<PlannerEvent>[],
  by: string,
): Promise<{ added: number; skipped: string[]; review: string[]; rejected: { name: string; reason: string }[]; outcomes: BulkOutcome[] }> {
  await ensureTab(EVENTS_TAB, EVENT_HEADERS);
  const existing = await readPlannerEvents(true);
  const official = await officialPortcoNames();
  const now = new Date().toISOString();
  const rows: string[][] = [];
  const skipped: string[] = [];
  const review: string[] = [];
  const outcomes: BulkOutcome[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const [index,i] of inputs.entries()) {
    const e = clean({ ...i, urid: crypto.randomUUID() }, by);
    if (!e.name) continue;
    const reason = !isIsoDate(e.start) ? "Missing or unreadable start date" : e.end && (!isIsoDate(e.end) || e.end < e.start) ? "End date is invalid or before start" : "";
    if (reason) {
      rejected.push({ name: e.name, reason });
      outcomes.push({ key:String(index),label:e.name,status:"failed",reason });
      continue;
    }
    const k = duplicateKey(e);
    const candidates = existing.filter(saved => (i.urid && saved.urid === i.urid) || (i.asanaGid && saved.asanaGid === i.asanaGid) || duplicateKey(saved) === k);
    if (candidates.length) {
      const exact = candidates.length === 1 && suppliedFieldsMatch((i.owner === undefined ? i : { ...i, owner: e.owner }) as Record<string,unknown>, candidates[0] as unknown as Record<string,unknown>, ["urid","createdBy","updated"]);
      if (exact) skipped.push(e.name); else review.push(e.name);
      outcomes.push({ key:String(index),label:e.name,status:exact ? "duplicate" : "review",reason:exact ? "Exact existing event; no repeat write." : "Possible matching event has different fields or tags; incoming version retained for review." });
      continue;
    }
    existing.push(e);
    outcomes.push({ key:String(index),label:e.name,status:"changed",reason:"Unique event saved." });
    rows.push(toRow(e, now, official));
  }
  if (rows.length) await appendRows(EVENTS_TAB, rows);
  return { added: rows.length, skipped, review, rejected, outcomes };
}

/** Write only changed cells of one event after re-reading its current row. */
export async function updatePlannerEvent(
  urid: string,
  patch: Partial<PlannerEvent>,
  expectedUpdated: string,
): Promise<PlannerEvent> {
  const rows = await readTab(EVENTS_TAB, true);
  if ((rows[0] || []).length < EVENT_HEADERS.length) {
    await writeRange(EVENTS_TAB, 1, 0, [EVENT_HEADERS]);
    rows[0] = EVENT_HEADERS;
  }
  const idx = headerIndex(rows);
  const i = rows.findIndex((r, n) => n > 0 && (r[idx["URID"]] || "").trim() === urid);
  if (i < 1) throw new Error("That event no longer exists.");
  const current = fromRow(rows[i], idx);
  if (expectedUpdated && current.updated && current.updated !== expectedUpdated)
    throw new Error("Someone else just changed this event. Reload and try again.");
  if (patch.status && patch.status !== current.status && patch.dtcStatus === undefined)
    patch = { ...patch, dtcStatus: patch.status === "Declined" ? "Declined" : patch.status === "Potential" ? "Considering" : "Confirmed" };
  const next = clean({ ...current, ...patch, urid }, current.createdBy);
  const created = rows[i][idx["Created"]] || "";
  const newRow = toRow(next, created, await officialPortcoNames());
  next.portcos = splitList(newRow[EVENT_HEADERS.indexOf("PortCos")]);
  const old = rows[i];
  // Write a contiguous span covering changed columns only.
  const changed = newRow.map((v, c) => (v !== (old[c] ?? "") ? c : -1)).filter((c) => c >= 0);
  if (changed.length) {
    const lo = Math.min(...changed), hi = Math.max(...changed);
    const span = newRow.slice(lo, hi + 1).map((v, k) => (changed.includes(lo + k) ? v : old[lo + k] ?? ""));
    await writeRange(EVENTS_TAB, i + 1, lo, [span]);
  }
  return next;
}

export async function addAttendees(rows: PlannerAttendee[]): Promise<number> {
  await ensureTab(ATTENDEES_TAB, ATTENDEE_HEADERS);
  // Fresh read so sequential uploads see each other; one person per event (email or full name).
  // A stronger status (e.g. Attended over an earlier Invited) upgrades the existing row in place.
  const raw = await readTab(ATTENDEES_TAB, true);
  const existing = raw.slice(1).map((r, index) => ({
    index, eventUrid: r[0] || "", name: r[1] || "", email: r[2] || "", status: r[4] || "",
  })).filter((a) => a.eventUrid);
  const { append, upgrades } = planAttendeeWrites(existing, rows);
  for (const u of upgrades) await writeRange(ATTENDEES_TAB, u.index + 2, 4, [[u.status]]);
  if (upgrades.length) cache.delete(ATTENDEES_TAB);
  await appendRows(ATTENDEES_TAB, append.map((a) => [a.eventUrid, a.name, a.email, a.kind, a.status, a.date]));
  return append.length + upgrades.length;
}

function trackerDate(raw: string, monthHint: string, year: number, maxMonth: number) {
  const first = parseTrackerDate(raw, year, monthHint);
  const month = first.start ? Number(first.start.slice(5, 7)) : 0;
  const y = trackerYearFor(month, maxMonth, year);
  return { ...(y === year ? first : parseTrackerDate(raw, y, monthHint)), month };
}

/** Re-derive DTC Status, dates and briefing category from the FY tabs; rewrites only changed rows. */
export async function repairPlannerEvents(): Promise<{ changed: number }> {
  await ensureTab(EVENTS_TAB, EVENT_HEADERS);
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const fy = new Map<string, { status: string; start: string; end: string }>();
  for (const tab of (await listTabs()).filter((t) => /^FY\s?\d{4}$/i.test(t))) {
    const r = await readTab(tab, true);
    const h = (r[0] || []).map((x) => (x || "").trim().toLowerCase());
    const di = h.findIndex((x) => /^date/.test(x)), si = h.findIndex((x) => /status/.test(x)), mi = h.findIndex((x) => /^month/.test(x));
    const ym = (r[0]?.[di] || "").match(/(20\d{2})/);
    const year = ym ? Number(ym[1]) : Number(tab.replace(/\D/g, "")) - 1;
    let maxMonth = 0;
    for (let n = 1; n < r.length; n++) {
      const d = trackerDate((r[n][di] || "").trim(), (r[n][mi] || "").trim(), year, maxMonth);
      maxMonth = Math.max(maxMonth, d.month);
      fy.set(`${tab}!${n + 1}`, { status: (r[n][si] || "").trim(), start: d.start, end: d.end });
    }
  }
  const official = await officialPortcoNames();
  let changed = 0;
  const out = rows.slice(1).map((r) => {
    if (!(r[idx["URID"]] || "").trim()) return r.map((v) => v ?? "");
    const e = fromRow(r, idx);
    const next = { ...e };
    const ref = e.source === "Tracker" ? fy.get(e.sourceRef.split(" · ")[0]) : undefined;
    if (ref) {
      next.dtcStatus = ref.status;
      if (ref.start) { next.start = ref.start; next.end = ref.end || ref.start; }
    }
    if (/brief/i.test(e.name) && !/vation|sagetap/i.test(e.name)) {
      next.subcategory = "DTC Curated Briefings";
      next.category = categoryOfSubcategory(next.subcategory);
    }
    const created = r[idx["Created"]] || "";
    const before = toRow(e, created, official);
    const after = toRow(next, created, official);
    if (after.join("\u0001") !== before.join("\u0001")) changed++;
    return after;
  });
  if (changed) await writeRange(EVENTS_TAB, 2, 0, out);
  return { changed };
}

// ── One-time seed from FY tabs ──────────────────────────────────
export async function seedFromTracker(by: string): Promise<{ added: number; skipped: number }> {
  const tabs = (await listTabs()).filter((t) => /^FY\s?\d{4}$/i.test(t));
  const inputs: Partial<PlannerEvent>[] = [];
  for (const tab of tabs) {
    const fy = Number(tab.replace(/\D/g, ""));
    const rows = await readTab(tab, true);
    const h = (rows[0] || []).map((x) => (x || "").trim().toLowerCase());
    const col = (re: RegExp) => h.findIndex((x) => re.test(x));
    const c = {
      month: col(/^month/), name: col(/^event/), date: col(/^date/), loc: col(/^location/), type: col(/^type/),
      status: col(/status/), source: col(/^source/), cat: col(/^category/), portco: col(/portco/),
      actions: col(/actions/), cov: col(/coverage/), partners: col(/partner/), contact: col(/contact/),
      notes: col(/^notes/), sidecar: col(/sidecar/), web: col(/website/),
    };
    const yearMatch = (rows[0]?.[c.date] || "").match(/(20\d{2})/);
    const year = yearMatch ? Number(yearMatch[1]) : fy - 1;
    let maxMonth = 0;
    for (let n = 1; n < rows.length; n++) {
      const r = rows[n];
      const g = (k: number) => (k >= 0 ? (r[k] || "").trim() : "");
      const name = g(c.name);
      if (!name) continue;
      const d = trackerDate(g(c.date), g(c.month), year, maxMonth);
      maxMonth = Math.max(maxMonth, d.month);
      inputs.push({
        name, start: d.start, end: d.end, location: g(c.loc),
        subcategory: mapTrackerCategory(g(c.cat), name), status: mapTrackerStatus(g(c.status)), dtcStatus: g(c.status),
        sectors: [g(c.type)].filter(Boolean), portcos: splitList(g(c.portco)), partners: splitList(g(c.partners)),
        owner: g(c.cov), website: g(c.web), lumaUrl: g(c.sidecar), notes: g(c.notes),
        actionsNeeded: g(c.actions), eventContact: g(c.contact),
        source: "Tracker", sourceRef: `${tab}!${n + 1}${g(c.source) ? ` · ${g(c.source)}` : ""}`,
      });
    }
  }
  const r = await addPlannerEvents(inputs, by);
  return { added: r.added, skipped: r.skipped.length };
}

// ── Asana sync (kept running during transition) ─────────────────
/** Add Asana events not yet in the DB (matched by gid, then name+date). Never overwrites. */
export async function syncAsanaEvents(asana: AsanaEvent[], by: string): Promise<{ added: number }> {
  const db = await readPlannerEvents(true);
  const gids = new Set(db.map((e) => e.asanaGid).filter(Boolean));
  const keys = new Set(db.map(duplicateKey));
  const inputs = asana
    .filter((a) => !a.gid.startsWith("app-") && a.name && !gids.has(a.gid))
    .filter((a) => !keys.has(duplicateKey({ name: a.name, start: a.date })))
    .map((a) => ({
      name: a.name, start: a.date, end: a.date, subcategory: asanaSubcategory(a),
      status: (a.status === "completed" || a.date ? "Confirmed" : "Potential") as PlannerStatus,
      sectors: a.sectors || [], portcos: a.portcos || [], owner: a.owner || "",
      format: a.format || "", networkCount: a.attendeeCount || 0,
      source: "Asana", sourceRef: `https://app.asana.com/0/0/${a.gid}`, asanaGid: a.gid,
    }));
  const r = await addPlannerEvents(inputs, by);
  return { added: r.added };
}

/**
 * One-time Asana enrichment: fill empty fields on matched rows from Asana,
 * merge same-date duplicate rows (Tracker row wins), and rewrite the Events DB
 * block once. Never touches DTC Status, category, or non-empty fields.
 */
export async function enrichFromAsana(
  asana: AsanaEvent[],
  by: string,
): Promise<{ enriched: number; merged: number; unmatchedAsana: number }> {
  await ensureTab(EVENTS_TAB, EVENT_HEADERS);
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const dataRows = rows.slice(1);
  const events = dataRows.filter((r) => (r[idx["URID"]] || "").trim()).map((r) => fromRow(r, idx));
  const plan = planAsanaEnrichment(events, asana);
  if (plan.updates.size === 0 && plan.removed.length === 0)
    return { enriched: 0, merged: 0, unmatchedAsana: plan.unmatched.length };

  const now = new Date().toISOString();
  const removed = new Set(plan.removed);
  const finalEvents = events
    .filter((e) => !removed.has(e.urid))
    .map((e) => {
      const u = plan.updates.get(e.urid);
      if (!u) return e;
      return { ...u, category: categoryOfSubcategory(u.subcategory, e.category), updated: now };
    });
  // Keep any blank/non-event rows that were interleaved, then pad so removed
  // rows are cleared rather than left as stale duplicates.
  const blanks = dataRows.filter((r) => !(r[idx["URID"]] || "").trim()).map((r) => r.map((v) => v ?? ""));
  const createdBy = new Map(events.map((e, i) => [e.urid, dataRows.filter((r) => (r[idx["URID"]] || "").trim())[i]?.[idx["Created"]] || ""]));
  const official = await officialPortcoNames();
  const out = finalEvents.map((e) => toRow(e, createdBy.get(e.urid) || now, official));
  const width = EVENT_HEADERS.length;
  const empty = () => Array.from({ length: width }, () => "");
  while (out.length + blanks.length < dataRows.length) out.push(empty());
  await writeRange(EVENTS_TAB, 2, 0, [...out, ...blanks]);
  cache.delete(EVENTS_TAB);
  void by;
  return { enriched: plan.updates.size, merged: plan.removed.length, unmatchedAsana: plan.unmatched.length };
}

// ── Add from link ───────────────────────────────────────────────
export async function extractEventFromUrl(url: string): Promise<Partial<PlannerEvent>> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) throw new Error("AI is not configured");
  let text = "";
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 VenturePulse" }, signal: AbortSignal.timeout(12000) });
    const html = await res.text();
    const meta = [...html.matchAll(/<meta[^>]+(?:property|name)="(og:[^"]+|description|twitter:[^"]+)"[^>]+content="([^"]*)"/gi)]
      .map((m) => `${m[1]}: ${m[2]}`).join("\n");
    const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n").slice(0, 4000);
    const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 7000);
    text = `${meta}\n${ld}\n${body}`;
  } catch {
    text = "(page unreachable)";
  }
  const today = new Date().toISOString().slice(0, 10);
  const res = await fetch("https://ai.gateway.lovable.dev/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Lovable-AIG-SDK": "fetch" },
    body: JSON.stringify({
      model: "openai/gpt-6-astra",
      store: false,
      reasoning: { effort: "low" },
      instructions: `Extract event details as JSON from the page. Today is ${today}. Dates YYYY-MM-DD ("" if unknown; pick the next future occurrence if the year is missing). location: "City" or "City, Country". format: in-person, virtual or hybrid. sector: one of Cyber, Data/AI, Supply Chain, Industry, Multiple, or "". notes: 1-2 plain sentences on what the event is and who attends.`,
      input: `URL: ${url}\n${text}`,
      text: { format: { type: "json_schema", name: "event", strict: true, schema: {
        type: "object", additionalProperties: false,
        required: ["name", "start", "end", "location", "format", "sector", "notes"],
        properties: {
          name: { type: "string" }, start: { type: "string" }, end: { type: "string" },
          location: { type: "string" }, format: { type: "string" }, sector: { type: "string" }, notes: { type: "string" },
        },
      } } },
    }),
  });
  if (!res.ok) throw new Error(`Could not read that page (AI ${res.status})`);
  const j = (await res.json()) as { output?: { content?: { type: string; text?: string }[] }[]; output_text?: string };
  const raw = j.output_text || j.output?.flatMap((o) => o.content || []).find((c) => c.type === "output_text")?.text || "{}";
  const o = JSON.parse(raw) as Record<string, string>;
  const isLuma = /lu\.ma|luma\.com/i.test(url);
  return {
    name: o.name || "", start: o.start || "", end: o.end || o.start || "", location: o.location || "",
    format: o.format || "", sectors: o.sector ? [o.sector] : [], notes: o.notes || "",
    website: isLuma ? "" : url, lumaUrl: isLuma ? url : "", source: "Link", sourceRef: url, status: "Potential",
  };
}

/** Manual merge: rewrite the keeper row, blank loser rows, move their attendance to the keeper. */
export async function mergeEventsManually(keeper: PlannerEvent, loserUrids: string[]): Promise<{ merged: number }> {
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const find = (u: string) => rows.findIndex((r, n) => n > 0 && (r[idx["URID"]] || "").trim() === u);
  const ki = find(keeper.urid);
  if (ki < 1) throw new Error("The event to keep no longer exists.");
  const losers = loserUrids.map(find);
  if (losers.some((i) => i < 1)) throw new Error("One of the events was already removed. Reload and try again.");
  const next = { ...keeper, updated: new Date().toISOString() };
  await writeRange(EVENTS_TAB, ki + 1, 0, [toRow(next, rows[ki][idx["Created"]] || "", await officialPortcoNames())]);
  const blank = EVENT_HEADERS.map(() => "");
  for (const i of losers) await writeRange(EVENTS_TAB, i + 1, 0, [blank]);
  const att = await readTab(ATTENDEES_TAB, true).catch(() => [] as string[][]);
  const set = new Set(loserUrids);
  if (att.some((r, n) => n > 0 && set.has(r[0]))) {
    await writeRange(ATTENDEES_TAB, 2, 0, att.slice(1).map((r) => [set.has(r[0]) ? keeper.urid : r[0] || ""]));
  }
  const acts = await readTab(EVENT_ACTIONS_TAB, true).catch(() => [] as string[][]);
  if (acts.some((r, n) => n > 0 && set.has(r[1]))) {
    await writeRange(EVENT_ACTIONS_TAB, 2, 1, acts.slice(1).map((r) => [set.has(r[1]) ? keeper.urid : r[1] || ""]));
  }
  cache.delete(EVENTS_TAB);
  return { merged: losers.length };
}

/** Delete an event: archive its row + attendee rows to "Deleted Events", then blank them. Contacts are untouched. */
export async function deletePlannerEvent(urid: string, expectedUpdated: string, by: string): Promise<{ attendees: number }> {
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const i = rows.findIndex((r, n) => n > 0 && (r[idx["URID"]] || "").trim() === urid);
  if (i < 1) throw new Error("That event was already deleted. Reload to refresh.");
  const current = fromRow(rows[i], idx);
  if (expectedUpdated && current.updated && current.updated !== expectedUpdated)
    throw new Error("Someone else just changed this event. Reload and try again.");
  const att = await readTab(ATTENDEES_TAB, true).catch(() => [] as string[][]);
  const attIdx = att.flatMap((r, n) => (n > 0 && (r[0] || "").trim() === urid ? [n] : []));
  await ensureTab("Deleted Events", ["Deleted At", "Deleted By", "Event URID", "Event Row (JSON)", "Attendees (JSON)"]);
  await appendRows("Deleted Events", [[
    new Date().toISOString(), by, urid,
    JSON.stringify(Object.fromEntries((rows[0] || []).map((h, c) => [h, rows[i][c] || ""]))),
    JSON.stringify(attIdx.map((n) => att[n])),
  ]]);
  await writeRange(EVENTS_TAB, i + 1, 0, [EVENT_HEADERS.map(() => "")]);
  for (const n of attIdx) await writeRange(ATTENDEES_TAB, n + 1, 0, [ATTENDEE_HEADERS.map(() => "")]);
  cache.delete(EVENTS_TAB);
  return { attendees: attIdx.length };
}

// ── Event history links (append-only; never edits events/activities) ──
export const HISTORY_TAB = "Event History Links";
export const HISTORY_HEADERS = [
  "Target URID", "Source Kind", "Source ID", "Source Name", "Source Date", "PortCos",
  "Match Reason", "Source URL", "Linked By", "Linked At", "Removed At",
];

export async function readHistoryLinks(fresh = false): Promise<Array<HistoryLink & { row: number; removedAt: string }>> {
  const rows = await readTab(HISTORY_TAB, fresh).catch(() => [] as string[][]);
  return rows.flatMap((r, n) => (n > 0 && r[0] ? [{
    targetUrid: r[0], kind: (r[1] === "activity" ? "activity" : "event") as HistoryLink["kind"], sourceId: r[2] || "",
    sourceName: r[3] || "", sourceDate: r[4] || "", portcos: splitList(r[5] || ""), reason: r[6] || "",
    sourceUrl: r[7] || "", linkedBy: r[8] || "", linkedAt: r[9] || "", removedAt: r[10] || "", row: n + 1,
  }] : []));
}

export async function activeHistoryLinks(fresh = false): Promise<HistoryLink[]> {
  return (await readHistoryLinks(fresh)).filter((l) => !l.removedAt);
}

export async function saveHistoryLinks(links: HistoryLink[]): Promise<{ added: number; skipped: number }> {
  await ensureTab(HISTORY_TAB, HISTORY_HEADERS);
  const existing = await activeHistoryLinks(true); // re-read right before append
  const fresh = newLinksOnly(links, existing);
  await appendRows(HISTORY_TAB, fresh.map((l) => [
    l.targetUrid, l.kind, l.sourceId, l.sourceName, l.sourceDate, l.portcos.join("; "),
    l.reason, l.sourceUrl, l.linkedBy, l.linkedAt, "",
  ]));
  return { added: fresh.length, skipped: links.length - fresh.length };
}

/** Marks only the link row removed; sources and events are untouched. */
export async function removeHistoryLink(targetUrid: string, kind: string, sourceId: string): Promise<boolean> {
  const rows = await readHistoryLinks(true);
  const hit = rows.filter((l) => !l.removedAt && l.targetUrid === targetUrid && l.kind === kind && l.sourceId === sourceId);
  for (const l of hit) await writeRange(HISTORY_TAB, l.row, 10, [[new Date().toISOString()]]);
  return hit.length > 0;
}

// ── Event Actions Register ("Event Actions" tab; append-only per logged action) ──
export async function readEventActions(fresh = false): Promise<EventActionEntry[]> {
  const rows = await readTab(EVENT_ACTIONS_TAB, fresh).catch(() => [] as string[][]);
  return collapseEventActionRows(rows.slice(1));
}

/**
 * Edit one register entry's text. Append-only: the edit is a newer row with the same
 * Action ID (readers show the newest), so the original wording stays in the sheet.
 * Refuses when the entry changed since the editor opened it.
 */
export async function editEventAction(input: {
  eventUrid: string; actionId: string; note: string; expectedNote: string; editedBy: string;
}): Promise<EventActionEntry> {
  await ensureTab(EVENT_ACTIONS_TAB, EVENT_ACTION_HEADERS);
  const current = (await readEventActions(true)).find((x) => x.id === input.actionId && x.eventUrid === input.eventUrid);
  if (!current) throw new Error("This note could not be found on this event. Reload and try again.");
  if (current.note.trim() !== input.expectedNote.trim())
    throw new Error("Someone else just changed this note. Reload to see the latest version, then edit again.");
  const note = input.note.trim();
  if (note === current.note.trim()) return current;
  const editedAt = new Date().toISOString();
  await appendRows(EVENT_ACTIONS_TAB, [[
    current.id, current.eventUrid, current.eventName, current.date, current.author, note,
    "", "", "", "", "", current.createdAt, input.editedBy, editedAt,
  ]]);
  return { ...current, note, editedBy: input.editedBy, editedAt };
}

export async function appendEventAction(entry: EventActionEntry): Promise<EventActionEntry> {
  await ensureTab(EVENT_ACTIONS_TAB, EVENT_ACTION_HEADERS);
  const existing = await readEventActions(true);
  const found = existing.find((x) => x.id === entry.id);
  if (found) return found;
  const people = sanitizeTaggedPeople(entry.people);
  const clean: EventActionEntry = { ...entry, people };
  await appendRows(EVENT_ACTIONS_TAB, [[
    clean.id, clean.eventUrid, clean.eventName, clean.date, clean.author, clean.note,
    people.length ? JSON.stringify(people) : "",
    clean.followUpId, clean.followUpTitle, clean.followUpDue, clean.followUpOwner, clean.createdAt,
  ]]);
  return clean;
}

// ── One-time PortCo name cleanup (backed up; rewrites only the PortCos cells that change) ──
export async function cleanupEventPortcoNames(apply: boolean): Promise<{
  changed: { urid: string; name: string; start: string; before: string[]; after: string[] }[];
  unresolved: { name: string; events: number }[];
  backupTab: string;
}> {
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const col = idx["PortCos"];
  if (col === undefined) throw new Error("Events DB has no PortCos column.");
  const official = await officialPortcoNames(true);
  if (!official.length) throw new Error("Could not read the Portfolio Companies list.");
  const changed: { urid: string; name: string; start: string; before: string[]; after: string[]; row: number }[] = [];
  const unresolved = new Map<string, number>();
  rows.forEach((r, n) => {
    if (n === 0 || !(r[idx["URID"]] || "").trim()) return;
    const before = splitList(r[col] || "");
    const { portcos, unresolved: miss } = canonicalEventPortcos(before, official);
    miss.forEach((m) => unresolved.set(m, (unresolved.get(m) || 0) + 1));
    if (portcos.join("; ") !== before.join("; ")) {
      changed.push({ urid: r[idx["URID"]].trim(), name: r[idx["Name"]] || "", start: r[idx["Start"]] || "", before, after: portcos, row: n + 1 });
    }
  });
  let backupTab = "";
  if (apply && changed.length) {
    backupTab = `Events DB Backup ${new Date().toISOString().slice(0, 16).replace("T", " ")} PortCo names`;
    await ensureTab(backupTab, rows[0] || EVENT_HEADERS);
    await writeRange(backupTab, 1, 0, rows.map((r) => (rows[0] || []).map((_, c) => r[c] ?? "")));
    // Re-check each row right before writing so a concurrent edit is never overwritten.
    const fresh = await readTab(EVENTS_TAB, true);
    const token = await getAccessToken();
    const data = changed
      .filter((c) => (fresh[c.row - 1]?.[idx["URID"]] || "").trim() === c.urid && splitList(fresh[c.row - 1]?.[col] || "").join("; ") === c.before.join("; "))
      .map((c) => ({ range: `${EVENTS_TAB}!${colLetters(col)}${c.row}`, values: [[c.after.join("; ")]] }));
    if (data.length) {
      const res = await sheetsFetch(`${base()}/values:batchUpdate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ valueInputOption: "RAW", data }),
      });
      if (!res.ok) throw new Error(`PortCo name cleanup failed [${res.status}]: ${await res.text()}`);
    }
    cache.delete(EVENTS_TAB);
  }
  return {
    changed: changed.map(({ row: _row, ...c }) => c),
    unresolved: [...unresolved].map(([name, events]) => ({ name, events })).sort((a, b) => b.events - a.events),
    backupTab,
  };
}

// ── Planner partner categories ("Planner Partners" tab; one row per partner+row, Removed At retires it) ──
export const PLANNER_PARTNERS_TAB = "Planner Partners";
const PLANNER_PARTNER_HEADERS = ["Partner", "Row", "Color", "Added By", "Added", "Removed At"];

async function readPartnerRows(fresh = false) {
  const tabs = await listTabs();
  if (!tabs.includes(PLANNER_PARTNERS_TAB)) return [] as Array<PlannerPartnerCategory & { row1: number; removedAt: string }>;
  const rows = await readTab(PLANNER_PARTNERS_TAB, fresh);
  return rows.slice(1).map((r, n) => ({
    partner: (r[0] || "").trim(), row: (r[1] || "").trim(), color: (r[2] || "").trim(), removedAt: (r[5] || "").trim(), row1: n + 2,
  })).filter((r) => r.partner && (PARTNER_ROWS as readonly string[]).includes(r.row));
}

export async function readPlannerPartners(fresh = false): Promise<PlannerPartnerCategory[]> {
  const seen = new Set<string>();
  return (await readPartnerRows(fresh)).filter((r) => !r.removedAt).filter((r) => {
    const k = `${r.row}|${r.partner.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map(({ partner, row, color }) => ({ partner, row, color }));
}

export async function addPlannerPartner(partner: string, row: string, by: string): Promise<PlannerPartnerCategory[]> {
  if (!(PARTNER_ROWS as readonly string[]).includes(row)) throw new Error("Partners can only be added to Partner-led events or Briefings.");
  const name = partner.trim();
  const current = await readPlannerPartners(true);
  if (current.some((x) => x.row === row && x.partner.toLowerCase() === name.toLowerCase())) return current;
  await ensureTab(PLANNER_PARTNERS_TAB, PLANNER_PARTNER_HEADERS);
  const color = nextPartnerColor(current);
  await appendRows(PLANNER_PARTNERS_TAB, [[name, row, color, by, new Date().toISOString(), ""]]);
  return [...current, { partner: name, row, color }];
}

export async function removePlannerPartner(partner: string, row: string): Promise<PlannerPartnerCategory[]> {
  const rows = await readPartnerRows(true);
  const now = new Date().toISOString();
  for (const r of rows.filter((x) => !x.removedAt && x.row === row && x.partner.toLowerCase() === partner.trim().toLowerCase()))
    await writeRange(PLANNER_PARTNERS_TAB, r.row1, 5, [[now]]);
  cache.delete(PLANNER_PARTNERS_TAB);
  return readPlannerPartners(true);
}

// ── One-time label rename (backed up; rewrites only Category/Subcategory/DTC Status cells that change) ──
export async function renameLegacyEventLabels(apply: boolean): Promise<{ changed: number; byField: Record<string, number>; backupTab: string }> {
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const cols = { Category: idx["Category"], Subcategory: idx["Subcategory"], "DTC Status": idx["DTC Status"] };
  const edits: { row: number; col: number; before: string; after: string; urid: string }[] = [];
  const byField: Record<string, number> = {};
  rows.forEach((r, n) => {
    const urid = (r[idx["URID"]] || "").trim();
    if (n === 0 || !urid) return;
    const sub = canonicalSubcategory(r[cols.Subcategory] || "");
    const next: Record<string, string> = {
      Subcategory: sub,
      Category: categoryOfSubcategory(sub, r[cols.Category] || ""),
      "DTC Status": canonicalDtcStatus(r[cols["DTC Status"]] || "") || (r[cols["DTC Status"]] || ""),
    };
    for (const [field, col] of Object.entries(cols)) {
      if (col === undefined) continue;
      const before = r[col] ?? "";
      if (before.trim() && before !== next[field]) {
        edits.push({ row: n + 1, col, before, after: next[field], urid });
        byField[`${field}: ${before} → ${next[field]}`] = (byField[`${field}: ${before} → ${next[field]}`] || 0) + 1;
      }
    }
  });
  let backupTab = "";
  if (apply && edits.length) {
    backupTab = `Events DB Backup ${new Date().toISOString().slice(0, 16).replace("T", " ")} labels`;
    await ensureTab(backupTab, rows[0] || EVENT_HEADERS);
    await writeRange(backupTab, 1, 0, rows.map((r) => (rows[0] || []).map((_, c) => r[c] ?? "")));
    const fresh = await readTab(EVENTS_TAB, true);
    const data = edits
      .filter((e) => (fresh[e.row - 1]?.[idx["URID"]] || "").trim() === e.urid && (fresh[e.row - 1]?.[e.col] ?? "") === e.before)
      .map((e) => ({ range: `${EVENTS_TAB}!${colLetters(e.col)}${e.row}`, values: [[e.after]] }));
    const token = await getAccessToken();
    for (let i = 0; i < data.length; i += 500) {
      const res = await sheetsFetch(`${base()}/values:batchUpdate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ valueInputOption: "RAW", data: data.slice(i, i + 500) }),
      });
      if (!res.ok) throw new Error(`Label rename failed [${res.status}]: ${await res.text()}`);
    }
    cache.delete(EVENTS_TAB);
  }
  return { changed: edits.length, byField, backupTab };
}

// ── One-time: tag a partner as primary on briefings named after it (backed up; changed cells only) ──
export async function tagBriefingPartner(partner: string, legacySub: string, color: string, apply: boolean, by: string) {
  const rows = await readTab(EVENTS_TAB, true);
  const idx = headerIndex(rows);
  const events = rows.slice(1).filter((r) => (r[idx["URID"]] || "").trim()).map((r) => fromRow(r, idx));
  const plan = planBriefingPartnerTags(events, partner, legacySub);
  let backupTab = "";
  let written = 0;
  if (apply && plan.length) {
    const partners = await readPlannerPartners(true);
    if (!partners.some((x) => x.row === BRIEFINGS && x.partner.toLowerCase() === partner.toLowerCase())) {
      await ensureTab(PLANNER_PARTNERS_TAB, PLANNER_PARTNER_HEADERS);
      const free = !partners.some((x) => x.color === color) ? color : nextPartnerColor(partners);
      await appendRows(PLANNER_PARTNERS_TAB, [[partner, BRIEFINGS, free, by, new Date().toISOString(), ""]]);
      cache.delete(PLANNER_PARTNERS_TAB);
    }
    backupTab = `Events DB Backup ${new Date().toISOString().slice(0, 16).replace("T", " ")} ${partner} briefings`;
    await ensureTab(backupTab, rows[0] || EVENT_HEADERS);
    await writeRange(backupTab, 1, 0, rows.map((r) => (rows[0] || []).map((_, c) => r[c] ?? "")));
    const fresh = await readTab(EVENTS_TAB, true);
    const official = await officialPortcoNames();
    const now = new Date().toISOString();
    const data: { range: string; values: string[][] }[] = [];
    for (const edit of plan) {
      const i = fresh.findIndex((r, n) => n > 0 && (r[idx["URID"]] || "").trim() === edit.urid);
      const before = events.find((e) => e.urid === edit.urid);
      if (i < 1 || !before || fromRow(fresh[i], idx).updated !== before.updated) continue; // edited since the read: skip
      const cur = fromRow(fresh[i], idx);
      const next = toRow({ ...cur, partners: edit.partners, subcategory: edit.subcategory, category: edit.category, updated: now }, fresh[i][idx["Created"]] || "", official);
      for (const col of ["Partners", "Subcategory", "Category", "Updated"]) {
        const c = EVENT_HEADERS.indexOf(col);
        if (c >= 0 && idx[col] === c && next[c] !== (fresh[i][c] ?? "")) data.push({ range: `${EVENTS_TAB}!${colLetters(c)}${i + 1}`, values: [[next[c]]] });
      }
      written++;
    }
    const token = await getAccessToken();
    for (let i = 0; i < data.length; i += 500) {
      const res = await sheetsFetch(`${base()}/values:batchUpdate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ valueInputOption: "RAW", data: data.slice(i, i + 500) }),
      });
      if (!res.ok) throw new Error(`Partner tagging failed [${res.status}]: ${await res.text()}`);
    }
    cache.delete(EVENTS_TAB);
  }
  return { plan, written, backupTab };
}
