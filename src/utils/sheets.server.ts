import { findCompanyClash, parseDomainList, validateDomainAliases } from "@/lib/company-domains";
import type {
  Contact,
  TargetLead,
  PortfolioCompany,
  Interaction,
  PortfolioEmployee,
  PortfolioEvent,
  PortfolioIntro,
  Temperature,
  InteractionType,
  PipelineStage,
  PortfolioDomain,
  OutreachAttempt,
  AsanaEvent,
  EventFormat,
  EngagementSource,
  BulkEditField,
  EmailActivityRecord,
  ConnectionPlan,
  PortCoExposure,
  AsanaActivity,
} from "@/lib/types";
import { scoreContact } from "@/lib/activity-score";
import { canonicalOwnerName } from "@/lib/user-ownership";
import { creationRating } from "@/lib/relationship-rating";
import { inferInterestAreas } from "@/lib/interest-domains";
import { normalizeEmails } from "@/lib/email";
import { normalizeLinkedinUrl } from "@/lib/linkedin";
import { planMissingUrids } from "@/lib/contact-ids";
import { resolveProspectEvents } from "@/lib/prospect-events";
import { isMergedStatus, splitList as splitIds } from "@/lib/contact-merge";
import { buildProspectView, contactHeaderFor, contactRowFromTarget, isProspectStatus, UNIFIED_CONTACT_COLUMNS, viewHeaders, type ProspectView } from "@/lib/unified-contacts";
import { normalizeSource, targetKeyOf, normalizeInteractionType } from "@/lib/types";
import { buildPortCoCanonicalMap, canonicalizePortCo } from "@/lib/portco-canonical";
import { normalizePortcoName } from "@/lib/portco-names";
import { normalizeSector, looksLikeJobTitle } from "@/lib/sectors";
import { shouldCatalogAsCrmEvent } from "@/lib/event-catalog";
import {
  formatEngagementSources,
  mergeEngagementSources,
  parseEngagementSources,
} from "@/lib/engagement-source";
import { getGoogleOAuthCreds, requireSpreadsheetId } from "./google.server";
import { createRequestState } from "./request-state.server";
import { applyMirrorWrite, memoryTtlMs, mirrorReplace, readThroughMirror } from "./sheet-mirror.server";
import { assertBulkWrite, bulkExecutionSignal, recordBulkRequest } from "./bulk-execution.server";
import {
  compareIsoDatesDesc,
  isoToSheetDate,
  parseToIsoDate,
  todayIso,
} from "@/lib/sheet-date";

// ── Cache ────────────────────────────────────────────────────
// Per-Worker memory cache in front of the database copy (sheet-mirror.server):
// short-lived while the copy is healthy so other Workers' saves show up quickly.
const cache = new Map<string, { data: string[][]; ts: number; ttl: number }>();

function getCached(key: string): string[][] | null {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.ts < entry.ttl) return entry.data;
  return null;
}
function setCache(key: string, data: string[][]) {
  cache.set(key, { data, ts: Date.now(), ttl: memoryTtlMs(key) });
}

// ── Google Auth (OAuth2 Refresh Token → access token) ────────
let cachedToken: { token: string; expiresAt: number } | null = null;

export async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 30_000) {
    return cachedToken.token;
  }

  const { clientId, clientSecret, refreshToken } = getGoogleOAuthCreds();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Google OAuth2 credentials (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) are not configured",
    );
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    signal: AbortSignal.timeout(15_000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google token refresh failed [${res.status}]: ${body}`);
  }

  const { access_token, expires_in } = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };

  cachedToken = { token: access_token, expiresAt: Date.now() + expires_in * 1000 };
  return access_token;
}

// ── Rate-limit-aware Sheets fetch ────────────────────────────
// Google Sheets allows only 60 write requests per minute per user. Bulk
// operations (imports, repairs, syncs) easily burst past that and come back as
// 429 RESOURCE_EXHAUSTED / RATE_LIMIT_EXCEEDED. Two guards:
//   1. Writes are serialized through a queue with a minimum spacing so we stay
//      under ~55 writes/min.
//   2. Any 429 / 5xx (read or write) is retried with exponential backoff +
//      jitter instead of surfacing as an error toast.
const WRITE_MIN_SPACING_MS = 1_100;
const MAX_SHEETS_RETRIES = 5;

const sheetsRequestState = createRequestState(() => ({
  writeChain: Promise.resolve() as Promise<unknown>,
  lastWriteAt: 0,
  inflightTabs: new Map<string, Promise<string[][]>>(),
  tabTitlesInflight: null as Promise<string[] | null> | null,
}));

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function runSheetsRequest(url: string, init: RequestInit): Promise<Response> {
  const isRead = (init.method || "GET").toUpperCase() === "GET";
  // Reads happen while a page is waiting to render, so they get a short, capped
  // retry budget; writes can afford to wait out a long rate-limit window.
  const maxRetries = isRead ? 2 : MAX_SHEETS_RETRIES;
  const capMs = isRead ? 1_200 : 30_000;
  let attempt = 0;
  for (;;) {
    bulkExecutionSignal()?.throwIfAborted();
    if (!isRead && (bulkExecutionSignal() || /Contacts|Targets/.test(decodeURIComponent(url)+String(init.body || "")))) await assertBulkWrite();
    const timeout = AbortSignal.timeout(20_000);
    const operationSignal = bulkExecutionSignal();
    const signal = AbortSignal.any([timeout,...(init.signal ? [init.signal] : []),...(operationSignal ? [operationSignal] : [])]);
    recordBulkRequest(isRead);
    const res = await fetch(url, { ...init, signal });
    // Non-idempotent appends and positional deletes may have committed on 5xx.
    // Return that uncertainty to the operation journal instead of replaying it.
    const retryable = res.status === 429 || (isRead && res.status >= 500 && res.status < 600);
    if (!retryable || attempt >= maxRetries) return res;
    await res.body?.cancel();
    const backoff = Math.min(capMs, 1_500 * 2 ** attempt) + Math.floor(Math.random() * 300);
    console.warn(
      `[sheets] ${res.status} from Sheets API — retrying in ${backoff}ms (attempt ${attempt + 1}/${maxRetries})`,
    );
    await sleep(backoff);
    attempt++;
  }
}


/** Fetch a Sheets API URL with retry; write methods are additionally throttled. */
export async function sheetsFetch(url: string, init: RequestInit = {}, opts: { mirrorTab?: string } = {}): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  if (method === "GET") return runSheetsRequest(url, init);

  const state = sheetsRequestState();
  const run = state.writeChain.then(async () => {
    const wait = WRITE_MIN_SPACING_MS - (Date.now() - state.lastWriteAt);
    if (wait > 0) await sleep(wait);
    const writingPeople = /Contacts|Targets/.test(decodeURIComponent(url)+String(init.body || ""));
    if (writingPeople) await assertBulkWrite();
    bulkExecutionSignal()?.throwIfAborted();
    try {
      return await runSheetsRequest(url, init);
    } finally {
      state.lastWriteAt = Date.now();
    }
  });
  // Keep the chain alive even if this request rejects.
  state.writeChain = run.catch(() => undefined);
  const res = await run;
  // Saved in Google — now apply the same change to the database copy.
  if (res.ok) await applyMirrorWrite(method, url, init.body, res, opts.mirrorTab).catch((e) => console.warn("[sheet-mirror] copy skipped:", e));
  return res;
}


// ── Unified people list ──────────────────────────────────────
// Prospecting is a Relationship Status on Contacts. Once Contacts carries the
// "Prospecting Stage" column, every legacy Targets read/write is served from the
// prospect-flagged Contacts rows (same row, same URID — never copied).
async function unifiedProspects(): Promise<boolean> {
  const rows = await fetchSheetTab(TAB_NAMES.contacts);
  return (rows[0] || []).some((h) => h.trim().toLowerCase() === "prospecting stage");
}
const prospectHeaders = () => viewHeaders(TARGET_HEADERS);
const prospectViewState = createRequestState(() => ({ view: null as ProspectView | null }));
async function prospectViewRows(fresh: boolean): Promise<string[][]> {
  const view = buildProspectView(await fetchSheetTab(TAB_NAMES.contacts, fresh), prospectHeaders());
  prospectViewState().view = view;
  return view.rows;
}
async function ensureUnifiedColumns(): Promise<void> {
  for (const h of [...UNIFIED_CONTACT_COLUMNS, ...prospectHeaders().map(contactHeaderFor)]) await ensureColumn(TAB_NAMES.contacts, h);
}
/** Resolve legacy view row numbers to live Contacts rows by URID, so concurrent edits never misdirect a write. */
async function prospectContactRows(viewRows: number[]): Promise<number[]> {
  const view = prospectViewState().view || buildProspectView(await fetchSheetTab(TAB_NAMES.contacts), prospectHeaders());
  const live = await fetchSheetTab(TAB_NAMES.contacts, true);
  const ch = (live[0] || []).map((h) => h.trim().toLowerCase()), u = ch.indexOf("urid"), st = ch.indexOf("relationship status");
  return viewRows.map((n) => {
    const urid = view.uridByViewRow[n - 1];
    if (!urid) throw new Error("Prospect row could not be identified; no change was saved.");
    const hits = live.flatMap((r, i) => (i > 0 && r[u] === urid && isProspectStatus(r[st] || "") ? [i + 1] : []));
    if (hits.length !== 1) throw new Error("Prospect changed while saving; refresh and try again.");
    return hits[0];
  });
}
async function updateProspectCells(updates: { range: string; value: string }[]): Promise<void> {
  if (!updates.length) return;
  const vh = prospectHeaders();
  const parsed = updates.map((x) => { const m = /^([A-Z]+)(\d+)$/.exec(x.range.trim()); if (!m) throw new Error(`Unsupported prospect range ${x.range}`); return { col: m[1], row: Number(m[2]), value: x.value }; });
  const letterIdx = (l: string) => [...l].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const rows = await prospectContactRows(parsed.map((p) => p.row));
  const live = await fetchSheetTab(TAB_NAMES.contacts);
  const ch = (live[0] || []).map((h) => h.trim().toLowerCase());
  const out: { range: string; value: string }[] = [];
  for (const [i, p] of parsed.entries()) {
    const header = vh[letterIdx(p.col)];
    if (!header) throw new Error(`Prospect column ${p.col} is not mapped.`);
    if (p.row === 1) continue; // header writes are handled by ensureColumn
    const c = ch.indexOf(contactHeaderFor(header).toLowerCase());
    if (c === -1) throw new Error(`Contacts is missing the "${contactHeaderFor(header)}" column.`);
    out.push({ range: `${colLetters(c)}${rows[i]}`, value: p.value });
  }
  await updateSheetCells(TAB_NAMES.contacts, out);
}
async function appendProspectRows(rows: string[][], literal = false): Promise<void> {
  if (!rows.length) return;
  await ensureUnifiedColumns();
  const ch = (await fetchSheetTab(TAB_NAMES.contacts, true))[0] || [];
  await appendSheetRows(TAB_NAMES.contacts, rows.map((r) => contactRowFromTarget(prospectHeaders(), r, ch)), literal);
}
// ── Fetch a single sheet tab ─────────────────────────────────
// Share pending reads only within the current request. Completed rows stay cached.

export async function fetchSheetTab(tabName: string, fresh = false): Promise<string[][]> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return prospectViewRows(fresh);
  if (fresh) {
    cache.delete(tabName);
    sheetsRequestState().inflightTabs.delete(tabName);
  }
  const cached = getCached(tabName);
  if (cached) return cached;

  const { inflightTabs } = sheetsRequestState();
  const existing = inflightTabs.get(tabName);
  if (existing) return existing;

  const run = (async () => {
    const spreadsheetId = requireSpreadsheetId();
    const startedAt = new Date();
    const { rows } = await readThroughMirror(spreadsheetId, tabName, fresh, async () => {
      const token = await getAccessToken();
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(tabName)}`;
      const res = await sheetsFetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.text();
        // Remember "no such tab yet" as an empty copy so later reads don't ask Google
        // again (they read it as empty); creating the tab later writes its header into it.
        if (res.status === 400 && /Unable to parse range/i.test(body)) await mirrorReplace(spreadsheetId, tabName, [], startedAt);
        throw new Error(`Sheets API error for tab "${tabName}" [${res.status}]: ${body}`);
      }
      const json = (await res.json()) as { values?: string[][] };
      return json.values || [];
    });
    setCache(tabName, rows);
    return rows;
  })().finally(() => {
    inflightTabs.delete(tabName);
  });

  inflightTabs.set(tabName, run);
  return run;
}

/** Read path for app-owned tabs: a missing tab reads as empty, with no
 *  metadata/ensureTab request — keeps page loads inside the Sheets read quota. */
export async function fetchSheetTabIfExists(tabName: string, fresh = false): Promise<string[][]> {
  try { return await fetchSheetTab(tabName, fresh); }
  catch (e) {
    if (/\[400\]/.test(String((e as Error)?.message)) && /Unable to parse range/i.test(String((e as Error)?.message))) {
      setCache(tabName, []);
      return [];
    }
    throw e;
  }
}

// ── Append a row to a sheet tab ──────────────────────────────
export async function appendSheetRow(tabName: string, values: string[]): Promise<void> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return appendProspectRows([values]);
  const spreadsheetId = requireSpreadsheetId();


  const token = await getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(tabName)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const res = await sheetsFetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values: [values] }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets append error for tab "${tabName}" [${res.status}]: ${body}`);
  }

  // Invalidate cache for this tab
  cache.delete(tabName);
}

// ── Append multiple rows to a sheet tab in one call ──────────
export async function appendSheetRows(tabName: string, rows: string[][], literal = false): Promise<void> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return appendProspectRows(rows, literal);
  if (rows.length === 0) return;
  const spreadsheetId = requireSpreadsheetId();

  const token = await getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(tabName)}:append?valueInputOption=${literal ? "RAW" : "USER_ENTERED"}&insertDataOption=INSERT_ROWS`;

  const res = await sheetsFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: rows }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets append error for tab "${tabName}" [${res.status}]: ${body}`);
  }
  cache.delete(tabName);
}

// ── Ensure a tab exists (creating it with a header row if not) ─
// Tabs confirmed to exist; checked once per server instance so page loads don't
// spend Sheets read quota on repeated metadata lookups.
const knownTabs = new Set<string>();

export async function ensureTab(tabName: string, headers: string[]): Promise<void> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return ensureUnifiedColumns();
  if (knownTabs.has(tabName)) return;
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;

  // Is the tab already present? (one shared metadata request for concurrent callers)
  const state = sheetsRequestState();
  if (!state.tabTitlesInflight) {
    state.tabTitlesInflight = (async () => {
      const metaRes = await sheetsFetch(`${base}?fields=sheets.properties.title`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!metaRes.ok) throw new Error("Could not verify sheet structure; no tab or header was created.");
      const meta = (await metaRes.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
      return (meta.sheets || []).map((s) => s.properties?.title || "");
    })().finally(() => { state.tabTitlesInflight = null; });
  }
  const titles = await state.tabTitlesInflight;
  if (titles) {
    titles.forEach((t) => t && knownTabs.add(t));
    if (knownTabs.has(tabName)) return;
  }

  // Create the tab.
  const addRes = await sheetsFetch(`${base}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tabName } } }] }),
  });
  if (!addRes.ok) {
    const body = await addRes.text();
    // A 400 "already exists" race is harmless; anything else is a real failure.
    if (!body.includes("already exists")) {
      throw new Error(`Sheets addSheet error for "${tabName}" [${addRes.status}]: ${body}`);
    }
    return;
  }

  // Write the header row.
  const headerUrl = `${base}/values/${encodeURIComponent(`${tabName}!A1`)}?valueInputOption=USER_ENTERED`;
  const headerRes = await sheetsFetch(headerUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: [headers] }),
  });
  if (!headerRes.ok) throw new Error("New sheet header could not be saved; review structure before retrying.");
  cache.delete(tabName);
}

// Extend a tab's header row in place so it contains at least `headers` columns.
// ensureTab only writes headers when it CREATES a tab, so a schema that grows new
// trailing columns (e.g. overflow cells for large payloads) needs this on tabs
// that already exist. Only extends — never reorders or shrinks — so existing data
// columns keep their positions. One PUT of the whole header row (no per-column
// race). Cheap no-op once the header row is already wide enough.
export async function ensureHeaderWidth(tabName: string, headers: string[]): Promise<void> {
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const getRes = await sheetsFetch(`${base}/values/${encodeURIComponent(`${tabName}!1:1`)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (getRes.ok) {
    const data = (await getRes.json()) as { values?: string[][] };
    const current = data.values?.[0] ?? [];
    if (current.length >= headers.length) return; // already wide enough
  }
  const headerUrl = `${base}/values/${encodeURIComponent(`${tabName}!A1`)}?valueInputOption=USER_ENTERED`;
  await sheetsFetch(headerUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: [headers] }),
  });
  cache.delete(tabName);
}

// Look up a tab's numeric sheetId (needed for structural batchUpdate requests
// like inserting a row). Returns null if the tab isn't found.
async function getSheetId(tabName: string): Promise<number | null> {
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const res = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return null;
  const meta = (await res.json()) as {
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  };
  const found = (meta.sheets || []).find((s) => s.properties?.title === tabName);
  return found?.properties?.sheetId ?? null;
}

// All tab titles physically present in the spreadsheet (not just the ones the app
// knows about in TAB_NAMES). Powers the Query agent's full-workbook read access.
export async function listSheetTabs(): Promise<string[]> {
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const res = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return [];
  const meta = (await res.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
  return (meta.sheets || []).map((s) => s.properties?.title).filter((t): t is string => !!t);
}

// ── Ensure a tab's first row is the header row ───────────────
// Unlike ensureTab (which only writes headers when it CREATES the tab), this
// repairs a tab that exists but whose first row is data — e.g. a Signals tab
// that was appended to before a header was ever written. It inserts a blank row
// at the top (shifting data down, never overwriting) and writes the headers.
export async function ensureHeaderRow(tabName: string, headers: string[]): Promise<void> {
  const rows = await fetchSheetTab(tabName).catch(() => [] as string[][]);
  const first = (rows[0] || []).map((c) => (c || "").trim().toLowerCase());
  // Already headed if the first row's first cell matches the first header.
  if (first[0] === (headers[0] || "").trim().toLowerCase()) return;
  if (rows.length === 0) return; // empty tab — ensureTab handles headers on create

  const sheetId = await getSheetId(tabName);
  if (sheetId == null) return; // best-effort: leave as-is if we can't resolve it
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;

  // Insert a blank row at the very top, then write the header into it.
  const ins = await sheetsFetch(`${base}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          insertDimension: {
            range: { sheetId, dimension: "ROWS", startIndex: 0, endIndex: 1 },
            inheritFromBefore: false,
          },
        },
      ],
    }),
  }, { mirrorTab: tabName });
  if (!ins.ok) return; // best-effort
  const headerUrl = `${base}/values/${encodeURIComponent(`${tabName}!A1`)}?valueInputOption=USER_ENTERED`;
  await sheetsFetch(headerUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: [headers] }),
  });
  cache.delete(tabName);
}

// ── Ensure a tab has a column with the given header ──────────
// Returns the 0-based column index. If the header is missing, it's appended as
// a new rightmost column (the header cell is written). Used to add the
// "Engagement Source" column to the existing PortCos Introduced tab in place.
export async function ensureColumn(tabName: string, header: string): Promise<number> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) {
    await ensureColumn(TAB_NAMES.contacts, contactHeaderFor(header));
    const vh = prospectHeaders();
    const at = vh.findIndex((h) => h.trim().toLowerCase() === header.trim().toLowerCase());
    if (at === -1) throw new Error(`Prospect field "${header}" is not mapped to the unified contact list.`);
    return at;
  }
  const rows = await fetchSheetTab(tabName);
  const headerRow = rows[0] || [];
  const idx = headerRow.findIndex((h) => h.trim().toLowerCase() === header.trim().toLowerCase());
  if (idx !== -1) return idx;
  const newIdx = headerRow.length;
  await updateSheetCell(tabName, `${colLetters(newIdx)}1`, header);
  return newIdx;
}

// ── Add header columns to the right of a tab ─────────────────
// Writes new header cells starting at 0-based `startIndex`, widening the tab's grid first when it
// is too narrow (a values write past the last column fails with "exceeds grid limits").
export async function addHeaderColumns(tabName: string, startIndex: number, headers: string[]): Promise<void> {
  if (!headers.length) return;
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const res = await sheetsFetch(`${base}?fields=sheets.properties(sheetId,title,gridProperties.columnCount)`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Could not read the "${tabName}" tab layout, so no column was added.`);
  const meta = (await res.json()) as { sheets?: Array<{ properties?: { sheetId?: number; title?: string; gridProperties?: { columnCount?: number } } }> };
  const tab = (meta.sheets || []).find((x) => x.properties?.title === tabName)?.properties;
  if (tab?.sheetId == null) throw new Error(`The "${tabName}" tab was not found, so no column was added.`);
  const need = startIndex + headers.length - (tab.gridProperties?.columnCount ?? 0);
  if (need > 0) {
    const grow = await sheetsFetch(`${base}:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ appendDimension: { sheetId: tab.sheetId, dimension: "COLUMNS", length: need } }] }),
    }, { mirrorTab: tabName });
    if (!grow.ok) throw new Error(`Could not widen the "${tabName}" tab [${grow.status}]: ${await grow.text()}`);
  }
  await updateSheetCells(tabName, headers.map((h, i) => ({ range: `${colLetters(startIndex + i)}1`, value: h })), true);
}

// ── Permanently remove a single data row (1-based; header row 1 is protected) ──
export async function deleteSheetRow(tabName: string, rowNumber: number): Promise<void> {
  if (!Number.isInteger(rowNumber) || rowNumber < 2) {
    throw new Error("Cannot delete the header row or an invalid row number.");
  }
  const sheetId = await getSheetId(tabName);
  if (sheetId == null) throw new Error(`The "${tabName}" tab was not found.`);
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const res = await sheetsFetch(`${base}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [{
        deleteDimension: {
          range: { sheetId, dimension: "ROWS", startIndex: rowNumber - 1, endIndex: rowNumber },
        },
      }],
    }),
  }, { mirrorTab: tabName });
  if (!res.ok) {
    throw new Error(`Sheets row delete error for "${tabName}" row ${rowNumber} [${res.status}]: ${await res.text()}`);
  }
  cache.delete(tabName);
}

// ── Update a specific cell in a sheet tab ────────────────────
export async function updateSheetCell(
  tabName: string,
  cellRange: string,
  value: string,
): Promise<void> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return updateProspectCells([{ range: cellRange, value }]);
  const spreadsheetId = requireSpreadsheetId();

  const token = await getAccessToken();
  const range = `${tabName}!${cellRange}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  const res = await sheetsFetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values: [[value]] }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets update error for "${range}" [${res.status}]: ${body}`);
  }

  cache.delete(tabName);
}

// ── Update many cells in one tab in a single API call ────────
// Each update is a cell range (e.g. "I42") + value. Uses values:batchUpdate so
// recomputing hundreds of ratings is one request rather than one-per-cell.
export async function updateSheetCells(
  tabName: string,
  updates: { range: string; value: string }[],
  literal = false,
): Promise<void> {
  if (updates.length === 0) return;
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return updateProspectCells(updates);
  const spreadsheetId = requireSpreadsheetId();

  const token = await getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`;

  const res = await sheetsFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      // literal (RAW) keeps values exactly as read, e.g. "+1 …" phones.
      valueInputOption: literal ? "RAW" : "USER_ENTERED",
      data: updates.map((u) => ({
        range: `${tabName}!${u.range}`,
        values: [[u.value]],
      })),
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets batchUpdate error for "${tabName}" [${res.status}]: ${body}`);
  }
  cache.delete(tabName);
}

// 0-based column index → A1 column letters (0 → A, 26 → AA).
export function colLetters(index: number): string {
  let s = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ── Overwrite a whole row (starting at column A) ─────────────
export async function writeSheetRow(
  tabName: string,
  rowNumber: number,
  values: string[],
): Promise<void> {
  const spreadsheetId = requireSpreadsheetId();

  const token = await getAccessToken();
  const range = `${tabName}!A${rowNumber}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  const res = await sheetsFetch(url, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: [values] }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets row write error for "${range}" [${res.status}]: ${body}`);
  }
  cache.delete(tabName);
}

/** Overwrite a block of rows starting at `startRow` (1-based, inclusive). */
export async function writeSheetBlock(
  tabName: string,
  startRow: number,
  values: string[][],
): Promise<void> {
  if (values.length === 0) return;
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const range = `${tabName}!A${startRow}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
  const res = await sheetsFetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets block write error for "${range}" [${res.status}]: ${body}`);
  }
  cache.delete(tabName);
}

// ── Column mapping helper ────────────────────────────────────
function mapRows<T>(rows: string[][], mapping: Record<string, string>): T[] {
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const fieldMap: Record<number, string> = {};

  for (const [sheetCol, fieldName] of Object.entries(mapping)) {
    const idx = headers.indexOf(sheetCol.toLowerCase());
    if (idx !== -1) fieldMap[idx] = fieldName;
  }

  return rows.slice(1).map((row) => {
    const obj: Record<string, string> = {};
    for (const [idx, field] of Object.entries(fieldMap)) {
      obj[field] = (row[Number(idx)] || "").trim();
    }
    return obj as unknown as T;
  });
}

// ══════════════════════════════════════════════════════════════
// COLUMN MAPPINGS — matched to actual Google Sheet
// Keys = sheet column header (case-insensitive), values = TS field
// ══════════════════════════════════════════════════════════════

// Tab names — matched to actual sheet
export const TAB_NAMES = {
  contacts: "Contacts",
  events: "Events",
  portcoIntros: "PortCos Introduced",
  interactions: "Notes",
  targets: "Targets",
  portfolio: "Portfolio Companies",
  signals: "Signals",
  signalsArchive: "Signals Archive",
  appEvents: "App Events",
  portcoIntel: "PortCo Intel",
  sumbleProspects: "Sumble Prospects",
  customerDiscovery: "Customer Discovery",
  targetAccounts: "Target Accounts",
  llmLog: "LLM_Query_Log",
  ratingHistory: "Rating History",
  ratingOverrides: "Rating Overrides",
  fieldProvenance: "Field Provenance",
  apolloRaw: "Apollo Raw",
  emailActivity: "Email Activity",
  importHistory: "Import History",
  opsLog: "Ops Log",
  eventSynopsis: "Event Synopsis",
  targetOutreach: "Target Outreach",
  targetStrategy: "Target Strategy",
  dailySnapshots: "Daily Snapshots",
  activityInsights: "Activity Insights Log",
  activityConnections: "Activity Connections",
  portcoExposure: "PortCo Event Exposure",
  bd: "BD",
  gtm: "GTM",
  portcoKpis: "PortCo KPIs",
  platformContent: "Platform Content",
  radarWatchlist: "Competitive Radar",
  theses: "Theses",
  thesisMatches: "Thesis Matches",
};

// One row per BD / GTM activity mirrored from its Asana Activity Tracking
// project. Append-only log, deduped on Activity GID so re-running the sync only
// adds activities created (or newly matched) since last time.
export const ACTIVITY_TRACK_HEADERS = [
  "Activity GID",
  "Date",
  "Name",
  "Type",
  "Status",
  "Owner",
  "Company",
  "Person",
  "Completed",
  "Notes",
  "URL",
];

export interface ActivityTrackSyncResult {
  /** New BD activity rows written this run. */
  bdLogged: number;
  /** New GTM activity rows written this run. */
  gtmLogged: number;
  /** BD activities skipped because already present (by GID). */
  bdSkipped: number;
  /** GTM activities skipped because already present (by GID). */
  gtmSkipped: number;
  /** Titles of new BD rows written this run. */
  bdItems: string[];
  /** Titles of new GTM rows written this run. */
  gtmItems: string[];
}

// Order values to ACTIVITY_TRACK_HEADERS.
function activityTrackRow(a: AsanaActivity): string[] {
  return [
    a.gid,
    isoToSheetDate(a.date) || "",
    a.name || "",
    a.type || "",
    a.status || "",
    canonicalOwnerName(a.owner),
    a.company || "",
    a.person || "",
    a.completed ? "TRUE" : "FALSE",
    a.notes || "",
    a.url || "",
  ];
}

function activityItemLabel(a: AsanaActivity): string {
  const bits = [
    a.name || "(untitled)",
    a.company ? `co:${a.company}` : "",
    a.person ? `person:${a.person}` : "",
    a.date || "",
    a.gid.startsWith("gmail-") ? "gmail" : "asana",
  ].filter(Boolean);
  return bits.join(" · ");
}

// Mirror one track's activities into its own tab (BD or GTM), deduped by GID.
// Gmail rows are refreshed in place (Type/Company/Person/Notes/…) so appointment
// → Meeting + multi-PortCo fixes land without deleting the sheet. Asana rows
// only backfill a blank Owner.
async function syncOneActivityTrack(
  tabName: string,
  activities: AsanaActivity[],
): Promise<{ logged: number; skipped: number; items: string[] }> {
  await ensureTab(tabName, ACTIVITY_TRACK_HEADERS);
  const rows = await fetchSheetTab(tabName).catch(() => [] as string[][]);
  const header = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const gidIdx = header.indexOf("activity gid");
  const ownerIdx = header.indexOf("owner");
  const col = (name: string) => header.indexOf(name);
  const byGid = new Map<string, { rowNumber: number; owner: string; cells: string[] }>();
  if (gidIdx !== -1) {
    for (let i = 1; i < rows.length; i++) {
      const g = (rows[i][gidIdx] || "").trim();
      if (!g) continue;
      byGid.set(g, {
        rowNumber: i + 1,
        owner: ownerIdx !== -1 ? (rows[i][ownerIdx] || "").trim() : "",
        cells: rows[i],
      });
    }
  }

  const newRows: string[][] = [];
  const items: string[] = [];
  const cellUpdates: { range: string; value: string }[] = [];
  let skipped = 0;

  const putIfChanged = (
    rowNumber: number,
    colIdx: number,
    next: string | undefined,
    prev: string,
  ) => {
    if (colIdx < 0) return;
    const value = next ?? "";
    if ((prev || "").trim() === value.trim()) return;
    cellUpdates.push({ range: `${colLetters(colIdx)}${rowNumber}`, value });
  };

  for (const raw of activities) {
    // Teammates are always stored by official name, never by email.
    const a = raw.owner ? { ...raw, owner: canonicalOwnerName(raw.owner) } : raw;
    const existing = byGid.get(a.gid);
    if (existing) {
      skipped++;
      if (a.gid.startsWith("gmail-")) {
        // Refresh classification so Meeting + multi-PortCo company stick on re-sync.
        const c = existing.cells;
        putIfChanged(existing.rowNumber, col("name"), a.name, c[col("name")] || "");
        putIfChanged(existing.rowNumber, col("type"), a.type, c[col("type")] || "");
        putIfChanged(existing.rowNumber, col("status"), a.status, c[col("status")] || "");
        putIfChanged(existing.rowNumber, col("owner"), a.owner, c[col("owner")] || "");
        putIfChanged(existing.rowNumber, col("company"), a.company, c[col("company")] || "");
        putIfChanged(existing.rowNumber, col("person"), a.person, c[col("person")] || "");
        putIfChanged(existing.rowNumber, col("notes"), a.notes, c[col("notes")] || "");
        putIfChanged(
          existing.rowNumber,
          col("completed"),
          a.completed ? "TRUE" : "FALSE",
          c[col("completed")] || "",
        );
      } else if (a.owner && ownerIdx !== -1 && !existing.owner) {
        cellUpdates.push({
          range: `${colLetters(ownerIdx)}${existing.rowNumber}`,
          value: a.owner,
        });
      }
      continue;
    }
    byGid.set(a.gid, { rowNumber: -1, owner: a.owner || "", cells: [] });
    newRows.push(activityTrackRow(a));
    items.push(activityItemLabel(a));
  }

  if (newRows.length > 0) await appendSheetRows(tabName, newRows);
  if (cellUpdates.length > 0) await updateSheetCells(tabName, cellUpdates);
  return { logged: newRows.length, skipped, items };
}

/** Load BD + GTM Owner→GID ownership for a signed-in teammate. */
export async function buildOwnershipIndex(userEmail: string): Promise<{
  email: string;
  ownedGids: string[];
  firstName: string;
  displayName: string;
}> {
  const { teamProfile, buildOwnedGidSet } = await import("@/lib/user-ownership");
  const profile = teamProfile(userEmail);
  if (!profile) {
    return { email: userEmail, ownedGids: [], firstName: "there", displayName: userEmail };
  }
  const [bd, gtm] = await Promise.all([
    fetchSheetTab(TAB_NAMES.bd).catch(() => [] as string[][]),
    fetchSheetTab(TAB_NAMES.gtm).catch(() => [] as string[][]),
  ]);
  const owned = buildOwnedGidSet([bd, gtm], profile);
  return {
    email: profile.email,
    ownedGids: [...owned],
    firstName: profile.firstName,
    displayName: profile.displayName,
  };
}

/** Contacts attributed to the user via activity ownership. */
export async function buildMyContacts(userEmail: string): Promise<Contact[]> {
  const { teamProfile, filterMyContacts } = await import("@/lib/user-ownership");
  const profile = teamProfile(userEmail);
  if (!profile) return [];
  const [contacts, index] = await Promise.all([buildContacts(), buildOwnershipIndex(userEmail)]);
  return filterMyContacts(contacts, new Set(index.ownedGids), profile);
}

// Split Asana activities by track and mirror each into its own tab (BD / GTM).
// Idempotent: deduped by Activity GID, so it's safe to run repeatedly.
export async function syncActivityTracks(
  activities: AsanaActivity[],
): Promise<ActivityTrackSyncResult> {
  const bd = activities.filter((a) => a.track === "BD");
  const gtm = activities.filter((a) => a.track === "GTM");

  const [bdRes, gtmRes] = await Promise.all([
    syncOneActivityTrack(TAB_NAMES.bd, bd),
    syncOneActivityTrack(TAB_NAMES.gtm, gtm),
  ]);

  return {
    bdLogged: bdRes.logged,
    gtmLogged: gtmRes.logged,
    bdSkipped: bdRes.skipped,
    gtmSkipped: gtmRes.skipped,
    bdItems: bdRes.items,
    gtmItems: gtmRes.items,
  };
}

const ACTIVITY_TRACK_COLS: Record<string, string> = {
  "Activity GID": "gid",
  Date: "date",
  Name: "name",
  Type: "type",
  Status: "status",
  Owner: "owner",
  Company: "company",
  Person: "person",
  Completed: "completed",
  Notes: "notes",
  URL: "url",
};

type ActivityTrackRow = {
  gid: string;
  date: string;
  name: string;
  type: string;
  status: string;
  owner: string;
  company: string;
  person: string;
  completed: string;
  notes: string;
  url: string;
};

function parseActivityTrackTab(rows: string[][], track: "BD" | "GTM"): AsanaActivity[] {
  return mapRows<ActivityTrackRow>(rows, ACTIVITY_TRACK_COLS)
    .filter((r) => (r.gid || "").trim())
    .map((r) => ({
      gid: r.gid,
      track,
      name: r.name || "",
      date: parseToIsoDate(r.date) || undefined,
      completed: /^(true|yes|1)$/i.test(r.completed || ""),
      status: r.status || undefined,
      owner: canonicalOwnerName(r.owner) || undefined,
      type: r.type || undefined,
      company: r.company || undefined,
      person: r.person || undefined,
      notes: r.notes || undefined,
      url: r.url || undefined,
    }));
}

/** BD + GTM activities as stored on the sheet tabs (newest first). */
export async function buildActivities(): Promise<AsanaActivity[]> {
  const [bd, gtm] = await Promise.all([
    fetchSheetTab(TAB_NAMES.bd).catch(() => [] as string[][]),
    fetchSheetTab(TAB_NAMES.gtm).catch(() => [] as string[][]),
  ]);
  const out = [...parseActivityTrackTab(bd, "BD"), ...parseActivityTrackTab(gtm, "GTM")];
  out.sort((a, b) => compareIsoDatesDesc(a.date || "", b.date || ""));
  return out;
}

// One row per day of headline counts — the baseline the Home page diffs against
// for its "+N this week" deltas (and the substrate for future sparklines).
export const DAILY_SNAPSHOT_HEADERS = [
  "Date",
  "Contacts",
  "Hot Leads",
  "Open Follow-ups",
  "Targets",
  "Portfolio",
];

export interface DailyMetrics {
  contacts: number;
  hotLeads: number;
  openFollowUps: number;
  targets: number;
  portfolio: number;
}

export interface SnapshotResult {
  today: DailyMetrics;
  /** The metrics row to diff against (closest snapshot on/before 7 days ago, else earliest prior). */
  baseline: DailyMetrics | null;
  baselineDate: string | null;
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().split("T")[0];
}

// Append today's headline counts (idempotently — once per day) and return the
// baseline row to diff against for "this week" deltas. Append-only: today's row
// is written the first time Home is opened each day; later opens reuse it.
export async function recordDailySnapshot(m: DailyMetrics): Promise<SnapshotResult> {
  await ensureTab(TAB_NAMES.dailySnapshots, DAILY_SNAPSHOT_HEADERS);
  const rows = await fetchSheetTab(TAB_NAMES.dailySnapshots).catch(() => [] as string[][]);
  const today = isoDay(Date.now());

  // Parse data rows (skip header) → { date, metrics }.
  const n = (v: string | undefined) => Number(v || "0") || 0;
  const parsed = rows.slice(1).map((r) => ({
    date: (r[0] || "").trim(),
    metrics: {
      contacts: n(r[1]),
      hotLeads: n(r[2]),
      openFollowUps: n(r[3]),
      targets: n(r[4]),
      portfolio: n(r[5]),
    } as DailyMetrics,
  }));

  if (!parsed.some((p) => p.date === today)) {
    await appendSheetRow(TAB_NAMES.dailySnapshots, [
      today,
      String(m.contacts),
      String(m.hotLeads),
      String(m.openFollowUps),
      String(m.targets),
      String(m.portfolio),
    ]);
  }

  // Baseline: prior days only, ISO dates sort lexically. Prefer the latest row
  // on/before a week ago; if none that old yet, fall back to the earliest prior.
  const weekAgo = isoDay(Date.now() - 7 * 86_400_000);
  const prior = parsed
    .filter((p) => p.date && p.date < today)
    .sort((a, b) => a.date.localeCompare(b.date));
  let chosen: (typeof prior)[number] | null = null;
  if (prior.length) {
    const onOrBeforeWeek = prior.filter((p) => p.date <= weekAgo);
    chosen = onOrBeforeWeek.length ? onOrBeforeWeek[onOrBeforeWeek.length - 1] : prior[0];
  }

  return { today: m, baseline: chosen?.metrics ?? null, baselineDate: chosen?.date ?? null };
}

export const TARGET_OUTREACH_HEADERS = [
  "Target Key",
  "Date",
  "Method",
  "Summary",
  "ID",
  "Target URID",
  // Activity GID of the Gmail/Asana row this entry mirrors — dedupe key so
  // re-running the sync never doubles an auto-logged email.
  "Source GID",
  // Portfolio companies mentioned in the touch (comma-separated names).
  "PortCos Mentioned",
];

// Persisted AI connection plan per target (append-only; latest row per key wins).
export const TARGET_STRATEGY_HEADERS = ["Target Key", "Plan JSON", "Updated", "Target URID"];

// Per-event synopsis (manual or LLM-drafted). Append-only; latest row per event
// name wins. Keyed by event name since events are Asana-sourced (read-only there).
export const EVENT_SYNOPSIS_HEADERS = ["Event Name", "Synopsis", "Updated"];

// Persisted record per CSV/paste import — surfaced in the "Import History" panel.
export const IMPORT_HISTORY_HEADERS = [
  "Import ID",
  "Timestamp",
  "Filename",
  "Source", // bulk_upload | smart_paste
  "Total Rows",
  "Imported",
  "Duplicates",
  "Invalid",
  "Enriched",
  "Failed",
];

// Unified audit trail for every import, export, and sync the app runs.
export const OPS_LOG_HEADERS = [
  "Timestamp",
  "Action", // import | export | sync
  "Source", // bulk_upload | smart_paste | contacts_csv | asana_activities | …
  "Status", // ok | error
  "Summary",
  "Records", // primary count (imported / exported / logged)
  "Details", // compact key=value extras
  "Items", // concrete list of what was written (one per line)
];

export type OpsLogAction =
  | "import"
  | "export"
  | "sync"
  | "edit" // bulk field updates, stage promotes
  | "delete" // bulk deletes
  | "enrich" // Apollo/Sumble enrichment runs
  | "maintenance" // data repairs (e.g. URID backfill)
  | "prune"; // retention pruning (archive/delete stale rows)

export interface OpsLogInput {
  action: OpsLogAction;
  source: string;
  status: "ok" | "error" | "warning";
  summary: string;
  records?: number;
  details?: Record<string, string | number | boolean | undefined | null>;
  /** Concrete items written this run (activity titles, contacts, etc.). */
  items?: string[];
}

function formatOpsDetails(details?: OpsLogInput["details"]): string {
  if (!details) return "";
  return Object.entries(details)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/** Join items for the sheet cell; caps length so a huge sync stays readable. */
export function formatOpsItems(items?: string[], maxItems = 80, maxChars = 45000): string {
  if (!items || items.length === 0) return "";
  const shown = items.slice(0, maxItems);
  let text = shown.join("\n");
  const omitted = items.length - shown.length;
  if (omitted > 0) text += `\n… +${omitted} more`;
  if (text.length > maxChars) {
    text = text.slice(0, maxChars - 20) + "\n… (truncated)";
  }
  return text;
}

/** Append one row to the Ops Log tab (creates the tab on first write). */
export async function logOpsEvent(data: OpsLogInput): Promise<void> {
  try {
    await ensureTab(TAB_NAMES.opsLog, OPS_LOG_HEADERS);
    // Existing workbooks created before "Items" still get the column appended.
    await ensureColumn(TAB_NAMES.opsLog, "Items");
    await appendSheetRow(TAB_NAMES.opsLog, [
      new Date().toISOString(),
      data.action,
      data.source,
      data.status,
      data.summary.slice(0, 500),
      data.records != null ? String(data.records) : "",
      formatOpsDetails(data.details).slice(0, 2000),
      formatOpsItems(data.items),
    ]);
  } catch (e) {
    // Never fail the primary operation because audit logging failed.
    console.error("[ops-log] failed to append:", e);
  }
}

// One parsed Ops Log row, for the in-app audit trail viewer.
export interface OpsLogEntry {
  timestamp: string;
  action: string;
  source: string;
  status: string;
  summary: string;
  records: number | null;
  details: string;
  items: string[];
}

// Read the Ops Log tab into typed entries, newest first. Header-aware (tolerant of
// column order / a missing "Items" column on older workbooks). Returns [] if the
// tab doesn't exist yet.
export async function buildOpsLog(limit = 500): Promise<OpsLogEntry[]> {
  const rows = await fetchSheetTab(TAB_NAMES.opsLog, true);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => headers.indexOf(name);
  const tIdx = idx("timestamp");
  const aIdx = idx("action");
  const sIdx = idx("source");
  const stIdx = idx("status");
  const sumIdx = idx("summary");
  const rIdx = idx("records");
  const dIdx = idx("details");
  const iIdx = idx("items");
  const cell = (row: string[], i: number) => (i !== -1 ? (row[i] || "").trim() : "");

  const entries: OpsLogEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const recordsRaw = cell(row, rIdx);
    const records = recordsRaw === "" ? null : Number(recordsRaw);
    entries.push({
      timestamp: cell(row, tIdx),
      action: cell(row, aIdx),
      source: cell(row, sIdx),
      status: cell(row, stIdx),
      summary: cell(row, sumIdx),
      records: Number.isFinite(records as number) ? (records as number) : null,
      details: cell(row, dIdx),
      items: cell(row, iIdx)
        ? cell(row, iIdx)
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    });
  }
  // Newest first; stable string compare on ISO timestamps.
  entries.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
  return entries.slice(0, limit);
}
// Typed, attributed email sends — the data foundation for surfacing outreach on
// the Events and PortCo modules and for the activity-weighted scorecard.
export const EMAIL_ACTIVITY_HEADERS = [
  "Contact Email",
  "Timestamp",
  "Subject",
  "Type", // PortCo | Event | General
  "Linked PortCo",
  "Linked Event",
];

// Per-field source tracking so non-destructive enrichment knows what a human
// has touched. Append-only; the latest row for an (email, field) pair wins.
export const FIELD_PROVENANCE_HEADERS = ["Email", "Field", "Source", "Updated", "URID"];

// Full last Apollo payload per contact, archived so nothing is ever lost.
export const APOLLO_RAW_HEADERS = ["Email", "Synced At", "Payload"];

// Append-only log of every automatic-scorecard tier change (and manual edits).
export const RATING_HISTORY_HEADERS = [
  "Timestamp",
  "Email",
  "Name",
  "Previous",
  "New",
  "Score",
  "Source", // "auto" | "manual"
  "Drivers",
];

// Current lock state per contact. Locked = the rating was set by hand and the
// automatic scorecard must leave it alone.
export const RATING_OVERRIDE_HEADERS = ["Email", "Locked", "Tier", "Updated", "URID"];

// Column order for the Target Accounts log (account-based people search + adds).
// Purpose distinguishes portfolio-development intros from investor/CVC outreach.
// PortCos / Tech Context are set by the Find-companies flow (install-tech search)
// and left blank by the plain Target Accounts finder.
export const TARGET_ACCOUNT_HEADERS = [
  "Date",
  "Purpose",
  "Account",
  "Account Domain",
  "Role Searched",
  "Name",
  "Title",
  "Email",
  "Phone",
  "Location",
  "LinkedIn",
  "Status",
  "PortCos",
  "Tech Context",
];

// Column order for the Customer Discovery cache tab. Like PortCo Intel, the full
// result is stored as JSON in the "Data" column; the flat columns are for
// human readability in the sheet.
export const CUSTOMER_DISCOVERY_HEADERS = [
  "Portfolio Company",
  "Generated At",
  "Opportunities",
  "Used Claude",
  "Credits Remaining",
  "Data",
];

// Audit-log columns for the LLM Query Tab (§5 of the spec). List-valued fields
// are stored as JSON strings so the whole record stays in one row.
export const LLM_QUERY_LOG_HEADERS = [
  "query_id",
  "session_id",
  "user",
  "timestamp_received",
  "timestamp_completed",
  "latency_ms",
  "input_text",
  "attachments_json",
  "clarification_json",
  "tools_called_json",
  "sources_json",
  "output_text",
  "output_artifacts_json",
  "model",
  "token_usage_json",
  "status",
  "review_required",
  "approved_by",
  "approved_at",
  "error_detail",
];

export interface AddContactInput {
  name: string;
  role: string;
  company: string;
  email: string;
  phone: string;
  location: string;
  prime: string;
  sector: string;
  temperature: string;
  ratingExplicitlySelected?: boolean;
  /** Sourced LinkedIn profile URL (written to the "LinkedIn" column). */
  linkedin?: string;
  /** Canonical origin (RecordSource). Written to the "Source" column — callers
   *  should ensureColumn("Source") first so the column exists. */
  source?: string;
  /** V2: supporting "why surfaced" reasoning, written to "Source Context". */
  sourceContext?: string;
  /** Campaign this contact came in under (Targeting provenance). */
  campaign?: string;
  /** Event roster this contact came from (Targeting provenance). */
  campaignEvent?: string;
  /** Portfolio companies the sourcing campaign was for. Stored comma-separated. */
  portcoTags?: string[];
  /** Apollo professional headline (written to the "Headline" column). */
  headline?: string;
  /** Pre-formatted employment history (written to "Employment History"). */
  employmentHistory?: string;
  /** When true, do not auto-stamp sector "Portfolio" from employer name.
   *  Used by the CRM "Add Contact" dialog so individual network adds stay on
   *  the Network page instead of disappearing into Portfolio-only. */
  skipPortfolioSector?: boolean;
  /** When true, stamp the Contacts "Follow Up Flag" column TRUE on create. */
  followUp?: boolean;
}

// Portfolio-company match: returns "Portfolio" when the given company (or any
// comma/semicolon/slash-separated token within it) exactly matches a portfolio
// company name, else "". Used to stamp a contact's sector on add/enrich.
// buildPortfolioCompanies is cached (5-min TTL) so repeated calls in an import
// loop don't re-hit the Sheets API.
export async function resolvePortfolioSector(company: string): Promise<string> {
  const raw = (company || "").trim();
  if (!raw) return "";
  const companies = await buildPortfolioCompanies().catch(() => []);
  const set = new Set(companies.map((c) => c.name.trim().toLowerCase()).filter(Boolean));
  if (set.size === 0) return "";
  const tokens = raw
    .split(/[,;/]/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  for (const t of [raw.toLowerCase(), ...tokens]) {
    if (set.has(t)) return "Portfolio";
  }
  return "";
}

export type AddContactResult =
  | { created: true; urid: string }
  | { created: false; urid: string; existing: import("@/lib/contact-identity").ExistingContact };

// Header-aware append to the Contacts tab: place each value in the column whose
// header matches, so the row aligns with WHATEVER order the columns are in.
// Shared by the addContact server fn and the prospect-importer.
//
// Duplicate gate: every caller goes through here, so before appending we read
// Contacts fresh and reuse anyone already saved with the same email, LinkedIn,
// or full name + company (Network or Prospecting). Nothing is appended or
// edited in that case — the caller gets the existing record back.
export async function addContactRow(data: AddContactInput): Promise<AddContactResult> {
  const { contactImportRejectReason } = await import("@/lib/contact-noise");
  const reject = contactImportRejectReason({
    name: data.name,
    email: data.email,
    company: data.company,
  });
  if (reject) {
    throw new Error(`Skipped contact import: ${reject}`);
  }

  const now = new Date().toISOString().split("T")[0];
  // Unify multi-email separators (| , whitespace) to "; " so the rest of the app
  // (primaryEmail, dedup, mailto) treats the cell consistently.
  const email = normalizeEmails(data.email);
  // Stamp a stable surrogate key on every new contact. Ensure the column exists
  // first so the header-aware append below has a slot to write it into.
  await ensureColumn(TAB_NAMES.contacts, "urid");
  // Ensure the enrichment columns exist when we have something to put in them.
  if (data.headline) await ensureColumn(TAB_NAMES.contacts, "Headline");
  if (data.employmentHistory) await ensureColumn(TAB_NAMES.contacts, "Employment History");
  if (data.linkedin) await ensureColumn(TAB_NAMES.contacts, "LinkedIn");

  // Sector: a portfolio-company employer usually wins ("Portfolio"); otherwise
  // keep whatever sector was passed in (e.g. the Apollo industry). CRM manual
  // adds can opt out so the contact stays visible on the Network page.
  const portfolioSector = data.skipPortfolioSector
    ? ""
    : await resolvePortfolioSector(data.company);
  const sector = portfolioSector || data.sector;

  const valueByHeader: Record<string, string> = {
    urid: crypto.randomUUID(),
    name: data.name,
    "full name": data.name,
    role: data.role,
    title: data.role,
    company: data.company,
    organization: data.company,
    email: email,
    "email address": email,
    "phone number": data.phone,
    phone: data.phone,
    location: data.location,
    city: data.location,
    linkedin: normalizeLinkedinUrl(data.linkedin),
    "relationship prime": canonicalOwnerName(data.prime),
    prime: canonicalOwnerName(data.prime),
    "industry category": sector,
    sector: sector,
    "relationship status": creationRating(data.temperature as Temperature, data.ratingExplicitlySelected),
    "follow up flag": data.followUp ? "TRUE" : "FALSE",
    "date added": now,
    // Canonical source — filled only when one of these columns exists.
    source: data.source ?? "",
    "lead source": data.source ?? "",
    origin: data.source ?? "",
    // V2 supporting reasoning.
    "source context": data.sourceContext ?? "",
    // Targeting provenance — persists campaign/event/portco tags into the CRM.
    campaign: data.campaign ?? "",
    event: data.campaignEvent ?? "",
    "portco tags": (data.portcoTags || []).map((t) => t.trim()).filter(Boolean).join(", "),
    // Apollo enrichment extras (written only if the columns exist).
    headline: data.headline ?? "",
    "employment history": data.employmentHistory ?? "",
  };

  const rows = await fetchSheetTab(TAB_NAMES.contacts, true);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const { findExistingContact } = await import("@/lib/contact-identity");
  const existing = findExistingContact(rows, { name: data.name, email, company: data.company, linkedin: data.linkedin });
  if (existing) {
    console.info(`[contacts] add skipped — already saved (${existing.reason})`, existing.urid || `row ${existing.row}`);
    return { created: false, urid: existing.urid, existing };
  }

  if (headers.length === 0) {
    await appendSheetRow(TAB_NAMES.contacts, [
      data.name,
      data.role,
      data.company,
      email,
      data.phone,
      data.location,
      canonicalOwnerName(data.prime),
      data.sector,
      creationRating(data.temperature as Temperature, data.ratingExplicitlySelected),
      data.followUp ? "TRUE" : "FALSE",
      now,
    ]);
  } else {
    await appendSheetRow(
      TAB_NAMES.contacts,
      headers.map((h) => valueByHeader[h] ?? ""),
    );
  }
  return { created: true, urid: valueByHeader["urid"] || "" };
}

// Column order for the PortCo Intel cache tab (Sumble results, cached to avoid
// re-spending credits). The full result is stored as JSON in the "Data" column;
// the flat columns are for human readability in the sheet.
export const PORTCO_INTEL_HEADERS = [
  "Company",
  "Org ID",
  "Org Name",
  "Domain",
  "Jobs Count",
  "Has Brief",
  "Fetched At",
  "Brief Fetched At",
  "Credits Remaining",
  "Data",
];

// Column order for the Sumble Prospects log (network-finder results + adds).
export const SUMBLE_PROSPECT_HEADERS = [
  "Date",
  "Focus",
  "Sumble Industry",
  "Name",
  "Title",
  "Job Level",
  "Company",
  "Company Domain",
  "Location",
  "LinkedIn",
  "Status",
  "Email",
  "Reason",
];

// Column order for the App Events tab (events added in-app, NOT written to Asana).
export const APP_EVENT_HEADERS = [
  "Name",
  "Date",
  "Status",
  "Type",
  "Lead",
  "Format",
  "Role",
  "Sectors",
  "PortCos",
];

// Column order for the Signals tab (created on first scan).
// New columns are appended at the END so existing rows (read/written positionally)
// stay valid — older 16-column rows simply read "" for Source Type / Doc URL.
export const SIGNAL_HEADERS = [
  "ID",
  "Date Found",
  "Type",
  "Status",
  "Person",
  "Company",
  "Email",
  "Category",
  "Signal",
  "Source URL",
  "Subject",
  "Body",
  "Relevance",
  "Justification",
  "Urgency",
  "Timing",
  "Source Type",
  "Doc URL",
  // Signals v2 event layer (additive — older rows read "" for these).
  "Event ID",
  "Materiality",
  "Rank Score",
  "Badges",
  "Score Breakdown",
  // Short card headline (written by the scan or the daily headline step).
  "Headline",
];

const CONTACT_COLS: Record<string, string> = {
  name: "name",
  role: "title",
  company: "company",
  email: "email",
  "phone number": "phone",
  location: "location",
  linkedin: "linkedinUrl",
  "relationship prime": "prime",
  "industry category": "sector",
  "relationship status": "temperature",
  "follow up flag": "followUpFlag",
  "date added": "dateAdded",
  "contact type": "contactType",
  "areas of interest": "areasOfInterest",
  "primary area of interest": "primaryArea",
  // Canonical record source (accept a couple of legacy header names).
  source: "source",
  "lead source": "source",
  origin: "source",
  "source context": "sourceContext",
  campaign: "campaign",
  event: "campaignEvent",
  "portco tags": "portcoTags",
  "tech stack": "techStack",
  "apollo enriched": "apolloEnriched",
  "apollo enriched date": "apolloEnrichedDate",
  urid: "urid",
  "merged urids": "mergedUrids",
};

const EVENT_COLS: Record<string, string> = {
  "contact urid": "curid",
  "contact email": "email",
  "event name": "eventName",
  date: "date",
  type: "type",
  "removed at": "removedAt",
};

const PORTCO_INTRO_COLS: Record<string, string> = {
  "contact urid": "curid",
  "contact email": "email",
  email: "email",
  "engagement context": "email",
  "portco name": "portcoName",
  date: "date",
  "engagement source": "source",
};

/** Canonical header row when the PortCos Introduced tab is created from scratch. */
export const PORTCO_INTRO_HEADERS = [
  "Contact URID",
  "Contact Email",
  "PortCo Name",
  "Date",
  "Engagement Source",
];

const PORTCO_INTRO_EMAIL_HEADERS = ["contact email", "email", "engagement context"];

function headerIdx(headers: string[], ...names: string[]): number {
  for (const n of names) {
    const i = headers.indexOf(n);
    if (i !== -1) return i;
  }
  return -1;
}

/**
 * Make the PortCos Introduced header row writable. The live tab has shipped
 * with "Engagement Context" (or "Email") in place of "Contact Email"; sync
 * used to no-op when that column was missing. Renames the alias in place and
 * ensures PortCo Name / Date / Source / URID exist.
 */
async function ensurePortcoIntroSchema(): Promise<string[][]> {
  await ensureTab(TAB_NAMES.portcoIntros, PORTCO_INTRO_HEADERS);
  let rows = await fetchSheetTab(TAB_NAMES.portcoIntros).catch(() => [] as string[][]);
  const headerRow = rows[0] || [];
  if (headerRow.every((c) => !(c || "").trim())) {
    await updateSheetCells(
      TAB_NAMES.portcoIntros,
      PORTCO_INTRO_HEADERS.map((h, i) => ({ range: `${colLetters(i)}1`, value: h })),
    );
    return fetchSheetTab(TAB_NAMES.portcoIntros);
  }

  const headers = headerRow.map((h) => h.trim().toLowerCase());
  if (!headers.includes("contact email")) {
    const aliasIdx = headerIdx(headers, "engagement context", "email");
    if (aliasIdx !== -1) {
      await updateSheetCell(TAB_NAMES.portcoIntros, `${colLetters(aliasIdx)}1`, "Contact Email");
      console.log(
        `[portco-intro] renamed "${headerRow[aliasIdx]}" → Contact Email (${colLetters(aliasIdx)}1)`,
      );
    } else {
      await ensureColumn(TAB_NAMES.portcoIntros, "Contact Email");
    }
  }
  await ensureColumn(TAB_NAMES.portcoIntros, "PortCo Name");
  await ensureColumn(TAB_NAMES.portcoIntros, "Date");
  await ensureColumn(TAB_NAMES.portcoIntros, "Engagement Source");
  await ensureColumn(TAB_NAMES.portcoIntros, "Contact URID");
  return fetchSheetTab(TAB_NAMES.portcoIntros);
}

function portcoIntroWriteHeaders(headers: string[]): Record<string, string> {
  const hasContactEmail = headers.includes("contact email");
  return {
    "contact urid": "urid",
    urid: "urid",
    "contact email": "email",
    email: "email",
    // Only dump email into leftover "Engagement Context" columns when that's
    // still the email header (pre-repair). After rename, leave extras blank.
    "engagement context": hasContactEmail ? "" : "email",
    "portco name": "portcoName",
    date: "date",
    "engagement source": "source",
  };
}

/** One PortCo Introduced row (header-aware write). */
export interface PortcoIntroRowInput {
  email: string;
  portcoName: string;
  date: string;
  source: string;
  urid?: string;
}

/** Desired PortCos Introduced fields — blank cells are filled, filled cells are left alone. */
export interface PortcoIntroUpsert {
  email: string;
  portcoName: string;
  date?: string;
  source?: string;
  urid?: string;
}

export interface PortcoIntroUpsertResult {
  /** New (contact, portco) rows appended. */
  appended: number;
  /** Existing rows that had a blank URID / date / source / name filled. */
  backfilled: number;
  /** Existing rows that gained an additional engagement source. */
  sourcesMerged: number;
}

/** Append PortCo Introduced rows in header order (URID-safe). */
export async function appendPortcoIntroRows(rows: PortcoIntroRowInput[]): Promise<void> {
  if (rows.length === 0) return;
  const sheetRows = await ensurePortcoIntroSchema();
  const headers = (sheetRows[0] || []).map((h) => h.trim().toLowerCase());
  const fieldOf = portcoIntroWriteHeaders(headers);

  const toValues = (r: PortcoIntroRowInput): string[] => {
    const values: Record<string, string> = {
      urid: r.urid ?? "",
      email: r.email,
      portcoName: r.portcoName,
      date: isoToSheetDate(r.date) || r.date,
      source: r.source,
    };
    return headers.length
      ? headers.map((h) => {
          const field = fieldOf[h];
          return field ? values[field] ?? "" : "";
        })
      : [r.email, r.portcoName, isoToSheetDate(r.date) || r.date, r.source];
  };

  const values = rows.map(toValues);
  const emailIdx = headerIdx(headers, ...PORTCO_INTRO_EMAIL_HEADERS);
  const portcoIdx = headerIdx(headers, "portco name");
  const dateIdx = headerIdx(headers, "date");
  const sourceIdx = headerIdx(headers, "engagement source");
  const uridIdx = headerIdx(headers, "contact urid", "urid");
  const coreIdx = [emailIdx, portcoIdx, dateIdx, sourceIdx, uridIdx].filter((i) => i >= 0);
  const coreEmpty = (row: string[] | undefined) =>
    coreIdx.every((i) => !((row || [])[i] || "").trim());
  let startRow = 2;
  for (let i = 1; i < sheetRows.length; i++) {
    if (coreEmpty(sheetRows[i])) {
      startRow = i + 1;
      break;
    }
    startRow = i + 2;
  }
  console.log(
    `[portco-intro] writing ${values.length} rows at ${TAB_NAMES.portcoIntros}!A${startRow} (${sheetRows.length} rows already in range)`,
  );
  await writeSheetBlock(TAB_NAMES.portcoIntros, startRow, values);
}

function sourcesFromRaw(raw?: string): EngagementSource[] {
  if (!(raw || "").trim()) return [];
  return parseEngagementSources(raw);
}

function portcoIntroKey(email: string, portco: string): string {
  return `${email.trim().toLowerCase()}|${portco.trim().toLowerCase()}`;
}

/**
 * Fill missing PortCos Introduced rows from sync, and backfill blank cells on
 * existing rows (Contact URID, Date, Engagement Source, canonical PortCo Name).
 * Never overwrites a filled date/source/URID except to union a new source.
 */
export async function upsertPortcoIntros(
  fills: PortcoIntroUpsert[],
  opts?: {
    uridByEmail?: Map<string, string>;
    canonicalPortcoNames?: string[];
  },
): Promise<PortcoIntroUpsertResult> {
  const result: PortcoIntroUpsertResult = { appended: 0, backfilled: 0, sourcesMerged: 0 };
  const uridByEmail = opts?.uridByEmail;
  const portCoMap = buildPortCoCanonicalMap(opts?.canonicalPortcoNames || []);

  await ensureTab(TAB_NAMES.portcoIntros, PORTCO_INTRO_HEADERS);
  const rows = await ensurePortcoIntroSchema();
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const emailIdx = headerIdx(headers, ...PORTCO_INTRO_EMAIL_HEADERS);
  const uridIdx = headerIdx(headers, "contact urid", "urid");
  const portcoIdx = headerIdx(headers, "portco name");
  const dateIdx = headerIdx(headers, "date");
  const sourceIdx = headerIdx(headers, "engagement source");
  if (portcoIdx === -1 || emailIdx === -1) {
    console.error(
      "[portco-intro] still missing Contact Email or PortCo Name after header repair; headers=",
      rows[0],
    );
    return result;
  }

  type Existing = {
    rowNumber: number;
    email: string;
    portco: string;
    date: string;
    source: string;
    urid: string;
  };
  const byKey = new Map<string, Existing>();
  const index = (e: Existing) => {
    byKey.set(portcoIntroKey(e.email, e.portco), e);
    if (e.urid) byKey.set(`${e.urid}|${e.portco}`, e);
  };
  for (let i = 1; i < rows.length; i++) {
    const email = (rows[i][emailIdx] || "").trim().toLowerCase();
    const portco = (rows[i][portcoIdx] || "").trim().toLowerCase();
    if (!email || !portco) continue;
    index({
      rowNumber: i + 1,
      email,
      portco,
      date: dateIdx === -1 ? "" : (rows[i][dateIdx] || "").trim(),
      source: sourceIdx === -1 ? "" : (rows[i][sourceIdx] || "").trim(),
      urid: uridIdx === -1 ? "" : (rows[i][uridIdx] || "").trim().toLowerCase(),
    });
  }

  const merged = new Map<string, PortcoIntroUpsert>();
  for (const f of fills) {
    const email = (f.email || "").trim();
    const name = canonicalizePortCo(f.portcoName || "", portCoMap) || (f.portcoName || "").trim();
    if (!email || !name) continue;
    const key = portcoIntroKey(email, name);
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { email, portcoName: name, date: f.date, source: f.source, urid: f.urid });
      continue;
    }
    const dates = [prev.date, f.date].map((d) => (d || "").trim()).filter(Boolean).sort();
    const sources = mergeEngagementSources(sourcesFromRaw(prev.source), sourcesFromRaw(f.source));
    merged.set(key, {
      email: prev.email,
      portcoName: prev.portcoName,
      date: dates[0] || prev.date || f.date,
      source: sources.length ? formatEngagementSources(sources) : prev.source || f.source,
      urid: (prev.urid || "").trim() || (f.urid || "").trim(),
    });
  }

  const cellUpdates: { range: string; value: string }[] = [];
  const touchedRows = new Set<number>();
  const markBackfill = (rowNumber: number) => {
    if (touchedRows.has(rowNumber)) return;
    touchedRows.add(rowNumber);
    result.backfilled++;
  };

  const findExisting = (email: string, portcoKey: string, urid?: string): Existing | undefined => {
    const u = (urid || "").trim().toLowerCase();
    if (u) {
      const hit = byKey.get(`${u}|${portcoKey}`);
      if (hit) return hit;
    }
    return byKey.get(portcoIntroKey(email, portcoKey));
  };

  const newRows: PortcoIntroRowInput[] = [];
  const queuedNew = new Set<string>();

  for (const fill of merged.values()) {
    const emailKey = fill.email.toLowerCase();
    const portcoKey = fill.portcoName.toLowerCase();
    const urid = (fill.urid || uridByEmail?.get(emailKey) || "").trim();
    const existing = findExisting(emailKey, portcoKey, urid);

    if (!existing) {
      const nk = portcoIntroKey(emailKey, portcoKey);
      if (queuedNew.has(nk)) continue;
      queuedNew.add(nk);
      newRows.push({
        email: fill.email,
        portcoName: fill.portcoName,
        date: parseToIsoDate(fill.date) || todayIso(),
        source:
          (fill.source || "").trim() || formatEngagementSources(["activity interaction"]),
        urid: urid || undefined,
      });
      continue;
    }

    if (uridIdx !== -1 && urid && !existing.urid) {
      cellUpdates.push({ range: `${colLetters(uridIdx)}${existing.rowNumber}`, value: urid });
      existing.urid = urid.toLowerCase();
      markBackfill(existing.rowNumber);
    }
    if (dateIdx !== -1 && (fill.date || "").trim() && !existing.date) {
      const date = isoToSheetDate(fill.date || "") || (fill.date || "").trim();
      cellUpdates.push({
        range: `${colLetters(dateIdx)}${existing.rowNumber}`,
        value: date,
      });
      existing.date = date;
      markBackfill(existing.rowNumber);
    }
    if (portcoIdx !== -1) {
      const currentName = (rows[existing.rowNumber - 1]?.[portcoIdx] || "").trim();
      if (
        fill.portcoName &&
        currentName &&
        currentName !== fill.portcoName &&
        currentName.toLowerCase() === fill.portcoName.toLowerCase()
      ) {
        cellUpdates.push({
          range: `${colLetters(portcoIdx)}${existing.rowNumber}`,
          value: fill.portcoName,
        });
        markBackfill(existing.rowNumber);
      }
    }
    const incoming = sourcesFromRaw(fill.source);
    if (sourceIdx === -1 || incoming.length === 0) continue;
    if (!existing.source) {
      const formatted = formatEngagementSources(incoming);
      cellUpdates.push({ range: `${colLetters(sourceIdx)}${existing.rowNumber}`, value: formatted });
      existing.source = formatted;
      markBackfill(existing.rowNumber);
    } else {
      const before = parseEngagementSources(existing.source);
      const after = mergeEngagementSources(before, incoming);
      const formatted = formatEngagementSources(after);
      if (formatted !== formatEngagementSources(before)) {
        cellUpdates.push({
          range: `${colLetters(sourceIdx)}${existing.rowNumber}`,
          value: formatted,
        });
        existing.source = formatted;
        result.sourcesMerged++;
      }
    }
  }

  if (uridByEmail || portCoMap.size > 0) {
    for (let i = 1; i < rows.length; i++) {
      const rowNumber = i + 1;
      const email = (rows[i][emailIdx] || "").trim().toLowerCase();
      const name = (rows[i][portcoIdx] || "").trim();
      const urid = uridIdx === -1 ? "" : (rows[i][uridIdx] || "").trim();
      if (uridIdx !== -1 && !urid && email && uridByEmail) {
        const next = uridByEmail.get(email);
        if (next) {
          cellUpdates.push({ range: `${colLetters(uridIdx)}${rowNumber}`, value: next });
          markBackfill(rowNumber);
        }
      }
      if (name && portCoMap.size > 0) {
        const canonical = canonicalizePortCo(name, portCoMap);
        if (canonical && canonical !== name) {
          cellUpdates.push({ range: `${colLetters(portcoIdx)}${rowNumber}`, value: canonical });
          markBackfill(rowNumber);
        }
      }
    }
  }

  if (newRows.length > 0) {
    await appendPortcoIntroRows(newRows);
    result.appended = newRows.length;
  }
  if (cellUpdates.length > 0) await updateSheetCells(TAB_NAMES.portcoIntros, cellUpdates);
  return result;
}

const INTERACTION_COLS: Record<string, string> = {
  "contact urid": "curid",
  "contact email": "email",
  timestamp: "date",
  "note content": "summary",
  "requires follow up": "isFollowUp",
  "follow up resolved": "followUpComplete",
  "follow up due": "followUpDue",
  type: "type",
  "source ref": "sourceRef",
  owner: "owner",
};

// Canonical Notes-tab column order used when the tab is created from scratch.
// Existing tabs may also carry a "Contact URID" column (appended by the urid
// migration); every write below is header-aware so values land in the right
// physical columns no matter where "Type" / "Contact URID" sit.
const INTERACTION_HEADERS = [
  "Contact Email",
  "Timestamp",
  "Note Content",
  "Requires Follow Up",
  "Follow Up Resolved",
  "Type",
];

export interface InteractionRowInput {
  email: string;
  date: string;
  summary: string;
  /** Interaction type (call/email/meeting/intro/event/note/follow-up). */
  type: InteractionType;
  requiresFollowUp: boolean;
  /** Follow-up already resolved (defaults false). */
  resolved?: boolean;
  /** Optional stable contact key; left blank falls back to the email join. */
  urid?: string;
  /** Optional external source reference (e.g. "asana:12345"). */
  sourceRef?: string;
  /** DTC teammate who owned the underlying BD/GTM activity. */
  owner?: string;
  followUpDue?: string;
}

// Append one or more interaction rows to the Notes tab in a single batched
// write. Header-aware: it ensures the "Type" column exists, then orders each
// row's values to the tab's actual header row, so it survives columns added by
// migrations (Contact URID) without misaligning.
export async function appendInteractionRows(rows: InteractionRowInput[]): Promise<void> {
  if (rows.length === 0) return;
  await ensureTab(TAB_NAMES.interactions, INTERACTION_HEADERS);
  await ensureColumn(TAB_NAMES.interactions, "Type");
  if (rows.some((r) => r.followUpDue)) await ensureColumn(TAB_NAMES.interactions, "Follow Up Due");
  if (rows.some((r) => r.sourceRef)) await ensureColumn(TAB_NAMES.interactions, "Source Ref");
  if (rows.some((r) => r.owner)) await ensureColumn(TAB_NAMES.interactions, "Owner");
  const sheetRows = await fetchSheetTab(TAB_NAMES.interactions).catch(() => [] as string[][]);
  const headers = (sheetRows[0] || []).map((h) => h.trim().toLowerCase());

  const toValues = (r: InteractionRowInput): string[] => {
    const byHeader: Record<string, string> = {
      "contact urid": r.urid ?? "",
      "contact email": r.email,
      timestamp: isoToSheetDate(r.date) || r.date,
      "note content": r.summary,
      "requires follow up": r.requiresFollowUp ? "TRUE" : "FALSE",
      "follow up resolved": r.resolved ? "TRUE" : "FALSE",
      type: r.type,
      "source ref": r.sourceRef ?? "",
      owner: r.owner ?? "",
      "follow up due": r.followUpDue ?? "",
    };
    return headers.length
      ? headers.map((h) => byHeader[h] ?? "")
      : [
          r.email,
          isoToSheetDate(r.date) || r.date,
          r.summary,
          r.requiresFollowUp ? "TRUE" : "FALSE",
          r.resolved ? "TRUE" : "FALSE",
          r.type,
          r.sourceRef ?? "",
          r.owner ?? "",
        ];
  };

  await appendSheetRows(TAB_NAMES.interactions, rows.map(toValues));
}

/**
 * Rewrite the note text of every Notes row carrying one Source Ref (e.g. the profile copies
 * of an event note). Row numbers come from a fresh read; only the Note Content cell changes.
 */
export async function updateInteractionSummaryBySourceRef(sourceRef: string, summary: string): Promise<number> {
  const ref = sourceRef.trim();
  if (!ref) return 0;
  const rows = await fetchSheetTab(TAB_NAMES.interactions, true);
  const hdr = (rows[0] || []).map((h) => (h || "").trim().toLowerCase());
  const refIdx = hdr.indexOf("source ref");
  const noteIdx = hdr.indexOf("note content");
  if (refIdx < 0 || noteIdx < 0) return 0;
  const updates: { range: string; value: string }[] = [];
  rows.forEach((r, n) => {
    if (n === 0 || (r[refIdx] || "").trim() !== ref || (r[noteIdx] || "") === summary) return;
    updates.push({ range: `${colLetters(noteIdx)}${n + 1}`, value: summary });
  });
  await updateSheetCells(TAB_NAMES.interactions, updates, true);
  return updates.length;
}

const TARGET_COLS: Record<string, string> = {
  urid: "urid",
  "contact type": "contactType",
  "first name": "firstName",
  "last name": "lastName",
  company: "company",
  role: "role",
  title: "role",
  linkedin: "linkedinUrl",
  "linkedin url": "linkedinUrl",
  email: "email",
  phone: "phone",
  "phone number": "phone",
  location: "location",
  city: "location",
  sector: "sector",
  // Header aliases seen in the live sheet / older exports — all feed `sector`.
  "sector focus": "sector",
  "focus area": "sector",
  "focus area(s)": "sector",
  industry: "sector",
  "industry category": "sector",
  stage: "stage",
  source: "originSource",
  "research purpose": "researchPurpose",
  "reason surfaced": "reasonSurfaced",
  campaign: "campaign",
  event: "event",
  "event name": "event",
  "portco tags": "portcoTags",
  "portfolio tags": "portcoTags",
  "portco tag": "portcoTags",
  "merged urids": "mergedUrids",
  "date added": "dateAdded",
  "last contacted": "lastContacted",
  "follow up flag": "followUpFlag",
  "follow up due": "followUpDue",
  prime: "prime",
  "contact prime": "prime",
};

// Canonical Targets tab header order. Reading is header-name based (robust to
// order); writing is positional, so appends MUST follow this order. "Reason
// Surfaced" is ensured via ensureColumn so existing sheets get it appended last.
export const TARGET_HEADERS = [
  "URID",
  "First Name",
  "Last Name",
  "Company",
  "Role",
  "LinkedIn",
  "Email",
  "Phone",
  "Location",
  "Sector",
  "Stage",
  "Source",
  "Research Purpose",
  "Date Added",
  "Last Contacted",
  "Reason Surfaced",
  "Campaign",
  "Event",
  "PortCo Tags",
  "Follow Up Flag",
  "Follow Up Due",
];

// One row to add to the Targets tab. Written header-aware (see appendTargetRows)
// so column order in the live sheet never has to match this shape.
export interface TargetRowInput {
  firstName: string;
  lastName: string;
  company: string;
  role: string;
  linkedin: string;
  email: string;
  phone?: string;
  location: string;
  sector: string;
  stage: string;
  source: string;
  researchPurpose: string;
  dateAdded?: string;
  lastContacted?: string;
  reasonSurfaced?: string;
  /** Why this list exists (free text, e.g. "Follow-up — Data Summit 2026"). */
  campaign?: string;
  /** Event name when the list came from an event roster. */
  event?: string;
  /** Portfolio companies this row is tagged to. Stored comma-separated. */
  portcoTags?: string[];
  /** Flag every row of this import for follow-up (event rosters). */
  followUp?: boolean;
  /** Optional follow-up due date (YYYY-MM-DD). */
  followUpDue?: string;
  /** Contact Prime (relationship owner), same vocabulary as the CRM. */
  prime?: string;
}

// Header-aware Targets append: stamps a stable URID on every new row and places
// each value in the column whose header matches, so a column insert in the Sheets
// UI can never silently misalign the write (the failure that produced fix_carmen).
export interface AppendTargetsResult { added: number; existing: { name: string; company: string; matchedName: string; reason: string }[] }
export async function appendTargetRows(all: TargetRowInput[]): Promise<AppendTargetsResult> {
  if (all.length === 0) return { added: 0, existing: [] };
  // One duplicate gate for every Prospecting add path (campaigns, prospect search, accounts,
  // V.I.C., theses): a person already anywhere in Contacts — Network or Prospecting, same email,
  // LinkedIn or full name + company — is never appended again, nor twice within one batch.
  const { findExistingContact } = await import("@/lib/contact-identity");
  const people = await fetchSheetTab(TAB_NAMES.contacts, true);
  const lists = [people];
  if (!(people[0] || []).some((h) => h.trim().toLowerCase() === "prospecting stage")) lists.push(await fetchSheetTab(TAB_NAMES.targets, true).catch(() => [] as string[][]));
  const batch: string[][] = [["name", "email", "company", "linkedin"]];
  const existing: AppendTargetsResult["existing"] = [];
  const inputs = all.filter((t) => {
    const name = `${t.firstName} ${t.lastName}`.trim();
    const id = { name, email: t.email, company: t.company, linkedin: t.linkedin };
    const hit = lists.map((rows) => findExistingContact(rows, id)).find(Boolean) || findExistingContact(batch, id);
    if (hit) { existing.push({ name, company: t.company, matchedName: hit.name || name, reason: hit.reason }); return false; }
    batch.push([name, t.email, t.company, t.linkedin]);
    return true;
  });
  if (inputs.length === 0) return { added: 0, existing };
  await ensureTab(TAB_NAMES.targets, TARGET_HEADERS);
  await ensureColumn(TAB_NAMES.targets, "URID");
  await ensureColumn(TAB_NAMES.targets, "Reason Surfaced");
  await ensureColumn(TAB_NAMES.targets, "Phone");
  await ensureColumn(TAB_NAMES.targets, "Campaign");
  await ensureColumn(TAB_NAMES.targets, "Event");
  await ensureColumn(TAB_NAMES.targets, "PortCo Tags");
  await ensureColumn(TAB_NAMES.targets, "Follow Up Flag");
  await ensureColumn(TAB_NAMES.targets, "Follow Up Due");
  if (inputs.some((t) => (t.prime || "").trim())) await ensureColumn(TAB_NAMES.targets, "Prime");

  const rows = await fetchSheetTab(TAB_NAMES.targets);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const today = new Date().toISOString().split("T")[0];

  const built = inputs.map((t) => {
    const valueByHeader: Record<string, string> = {
      urid: crypto.randomUUID(),
      "first name": t.firstName,
      "last name": t.lastName,
      company: t.company,
      role: t.role,
      linkedin: normalizeLinkedinUrl(t.linkedin),
      email: t.email,
      phone: t.phone || "",
      location: t.location,
      sector: t.sector,
      stage: t.stage,
      source: t.source,
      "research purpose": t.researchPurpose,
      "date added": t.dateAdded || today,
      "last contacted": t.lastContacted || "",
      "reason surfaced": t.reasonSurfaced || "",
      campaign: (t.campaign || "").trim(),
      event: (t.event || "").trim(),
      "portco tags": (t.portcoTags || [])
        .map((p) => p.trim())
        .filter(Boolean)
        .join(", "),
      "follow up flag": t.followUp ? "TRUE" : "FALSE",
      "follow up due": (t.followUpDue || "").trim(),
      prime: canonicalOwnerName(t.prime),
      "contact prime": canonicalOwnerName(t.prime),
    };
    return headers.map((h) => valueByHeader[h] ?? "");
  });

  // Literal cells: USER_ENTERED strips "+" from phones, so a successful save
  // failed read-back verification and stranded the shared bulk lock.
  await appendSheetRows(TAB_NAMES.targets, built, true);
  return { added: built.length, existing };
}

// Repair the Targets tab's stable-key column: create URID if the tab predates it,
// stamp a fresh UUID on every row whose URID cell is blank (legacy rows), and
// regenerate URIDs that collide (manual copy-paste in the Sheet). Only the URID
// column is touched — data columns are never moved, and reads are already
// header-aware so Title/Company/Sector stay put. Safe + idempotent: a second run
// with nothing to fix writes nothing. Outreach/strategy history that keyed on an
// old (duplicated) URID re-joins via the legacy email·name|company key, so no
// trail is lost. Returns the counts for a caller toast.
export async function repairTargetUrids(): Promise<{
  total: number;
  filled: number;
  deduped: number;
}> {
  await ensureTab(TAB_NAMES.targets, TARGET_HEADERS);
  await ensureColumn(TAB_NAMES.targets, "URID");

  const rows = await fetchSheetTab(TAB_NAMES.targets);
  if (rows.length < 2) return { total: 0, filled: 0, deduped: 0 };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  if (uridIdx === -1) return { total: 0, filled: 0, deduped: 0 };

  const updates: { range: string; value: string }[] = [];
  const seen = new Set<string>();
  let filled = 0;
  let deduped = 0;

  for (let i = 1; i < rows.length; i++) {
    const cur = (rows[i][uridIdx] || "").trim();
    const lower = cur.toLowerCase();
    if (!cur) {
      const fresh = crypto.randomUUID();
      updates.push({ range: `${colLetters(uridIdx)}${i + 1}`, value: fresh });
      seen.add(fresh.toLowerCase());
      filled++;
    } else if (seen.has(lower)) {
      const fresh = crypto.randomUUID();
      updates.push({ range: `${colLetters(uridIdx)}${i + 1}`, value: fresh });
      seen.add(fresh.toLowerCase());
      deduped++;
    } else {
      seen.add(lower);
    }
  }

  if (updates.length > 0) await updateSheetCells(TAB_NAMES.targets, updates);
  return { total: rows.length - 1, filled, deduped };
}

/**
 * Clean the Targets tab's "Sector" column so it only holds industries.
 *
 * Some legacy/Apollo imports wrote a person's headline or job title into the
 * Sector cell, which is why the Sector filter listed things like "Field CTO".
 * For each row: a recognized industry is rewritten in canonical casing
 * ("information technology & services" → "Technology"); a title-like value is
 * cleared from Sector and moved into Role when Role is blank (never overwriting
 * an existing Role). Only the Sector and (blank) Role cells are touched, so no
 * other column can shift. Idempotent — a second run writes nothing.
 */
export async function repairTargetSectors(): Promise<{
  total: number;
  cleared: number;
  normalized: number;
  movedToRole: number;
}> {
  await ensureTab(TAB_NAMES.targets, TARGET_HEADERS);
  const rows = await fetchSheetTab(TAB_NAMES.targets);
  const empty = { total: 0, cleared: 0, normalized: 0, movedToRole: 0 };
  if (rows.length < 2) return empty;

  const headers = rows[0].map((h) => (h || "").trim().toLowerCase());
  const sectorIdx = headers.findIndex((h) => TARGET_COLS[h] === "sector");
  if (sectorIdx === -1) return empty;
  const roleIdx = headers.findIndex((h) => h === "role" || h === "title");

  const updates: { range: string; value: string }[] = [];
  let cleared = 0;
  let normalized = 0;
  let movedToRole = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const raw = (row[sectorIdx] || "").trim();
    if (!raw) continue;
    const next = normalizeSector(raw);
    if (next === raw) continue;

    updates.push({ range: `${colLetters(sectorIdx)}${i + 1}`, value: next });
    if (next) {
      normalized++;
    } else {
      cleared++;
      const role = roleIdx === -1 ? "x" : (row[roleIdx] || "").trim();
      if (!role && looksLikeJobTitle(raw)) {
        updates.push({ range: `${colLetters(roleIdx)}${i + 1}`, value: raw });
        movedToRole++;
      }
    }
  }

  if (updates.length > 0) await updateSheetCells(TAB_NAMES.targets, updates);
  return { total: rows.length - 1, cleared, normalized, movedToRole };
}



// Change the Engagement Source(s) of an existing (contact, portco) intro in place —
// so a partner can reclassify a portfolio engagement (multi-select) without
// deleting and re-adding it. Matched by portco name + contact (URID preferred,
// else email), case-insensitive; the latest matching row wins (mirrors how
// buildContacts reads it). Falls back to appending a fresh row if none exists.
// `source` may be a single value or a semicolon/comma-joined multi list.
export async function setPortcoIntroSource(
  contactEmail: string,
  portcoName: string,
  source: string | EngagementSource[],
  curid?: string,
): Promise<{ success: boolean; updated: boolean }> {
  const email = (contactEmail || "").trim().toLowerCase();
  const uridKey = (curid || "").trim().toLowerCase();
  const portco = (portcoName || "").trim().toLowerCase();
  if ((!email && !uridKey) || !portco) return { success: false, updated: false };

  const formatted = Array.isArray(source)
    ? formatEngagementSources(source)
    : formatEngagementSources(parseEngagementSources(source));

  await ensureColumn(TAB_NAMES.portcoIntros, "Engagement Source");
  const rows = await fetchSheetTab(TAB_NAMES.portcoIntros);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const today = new Date().toISOString().split("T")[0];

  const appendFresh = async () => {
    await appendPortcoIntroRows([
      {
        email: contactEmail,
        portcoName,
        date: today,
        source: formatted,
        urid: curid,
      },
    ]);
  };

  if (rows.length < 2) {
    await appendFresh();
    return { success: true, updated: false };
  }

  const emailIdx = headers.indexOf("contact email");
  const uridIdx = headers.indexOf("contact urid");
  const portcoIdx = headers.indexOf("portco name");
  const sourceIdx = headers.indexOf("engagement source");
  if (portcoIdx === -1 || sourceIdx === -1) return { success: false, updated: false };

  // Last matching row (latest wins on read → edit that same row).
  let rowNum = -1;
  for (let i = 1; i < rows.length; i++) {
    if ((rows[i][portcoIdx] || "").trim().toLowerCase() !== portco) continue;
    const re = emailIdx !== -1 ? (rows[i][emailIdx] || "").trim().toLowerCase() : "";
    const ru = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if ((uridKey && ru === uridKey) || (email && re === email)) rowNum = i + 1;
  }

  if (rowNum === -1) {
    await appendFresh();
    return { success: true, updated: false };
  }
  await updateSheetCell(TAB_NAMES.portcoIntros, `${colLetters(sourceIdx)}${rowNum}`, formatted);
  return { success: true, updated: true };
}

/** Union a source onto an existing (contact, portco) engagement when it applies.
 *  No-op when the source is already present. Appends a row if none exists. */
export async function mergePortcoIntroSource(
  contactEmail: string,
  portcoName: string,
  sourceToAdd: EngagementSource,
  curid?: string,
): Promise<{ success: boolean; merged: boolean; added: boolean }> {
  const email = (contactEmail || "").trim().toLowerCase();
  const uridKey = (curid || "").trim().toLowerCase();
  const portco = (portcoName || "").trim().toLowerCase();
  if ((!email && !uridKey) || !portco || !sourceToAdd) {
    return { success: false, merged: false, added: false };
  }

  await ensureColumn(TAB_NAMES.portcoIntros, "Engagement Source");
  const rows = await fetchSheetTab(TAB_NAMES.portcoIntros);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const today = new Date().toISOString().split("T")[0];

  if (rows.length < 2) {
    await appendPortcoIntroRows([
      {
        email: contactEmail,
        portcoName,
        date: today,
        source: formatEngagementSources([sourceToAdd]),
        urid: curid,
      },
    ]);
    return { success: true, merged: false, added: true };
  }

  const emailIdx = headers.indexOf("contact email");
  const uridIdx = headers.indexOf("contact urid");
  const portcoIdx = headers.indexOf("portco name");
  const sourceIdx = headers.indexOf("engagement source");
  if (portcoIdx === -1 || sourceIdx === -1) {
    return { success: false, merged: false, added: false };
  }

  let rowNum = -1;
  let existingRaw = "";
  for (let i = 1; i < rows.length; i++) {
    if ((rows[i][portcoIdx] || "").trim().toLowerCase() !== portco) continue;
    const re = emailIdx !== -1 ? (rows[i][emailIdx] || "").trim().toLowerCase() : "";
    const ru = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if ((uridKey && ru === uridKey) || (email && re === email)) {
      rowNum = i + 1;
      existingRaw = rows[i][sourceIdx] || "";
    }
  }

  if (rowNum === -1) {
    await appendPortcoIntroRows([
      {
        email: contactEmail,
        portcoName,
        date: today,
        source: formatEngagementSources([sourceToAdd]),
        urid: curid,
      },
    ]);
    return { success: true, merged: false, added: true };
  }

  const before = parseEngagementSources(existingRaw);
  const after = mergeEngagementSources(before, sourceToAdd);
  if (after.length === before.length && after.every((s, i) => s === before[i])) {
    return { success: true, merged: false, added: false };
  }
  await updateSheetCell(
    TAB_NAMES.portcoIntros,
    `${colLetters(sourceIdx)}${rowNum}`,
    formatEngagementSources(after),
  );
  return { success: true, merged: true, added: false };
}

const PORTFOLIO_COLS: Record<string, string> = {
  urid: "urid",
  "company name": "name",
  website: "website",
  "focus area(s)": "domain",
  hq: "location",
  summary: "description",
  "domain aliases": "domainAliases",
  "dismissed domains": "dismissedDomains",
  "profile overrides": "profileOverrides",
};

// Canonical header row used when the Portfolio Companies tab is created from
// scratch. Existing tabs keep whatever columns they already have (the add path is
// header-aware), so this only matters on first-run.
const PORTFOLIO_HEADERS = ["URID", "Company Name", "Website", "Focus Area(s)", "HQ", "Summary"];

// ══════════════════════════════════════════════════════════════
// DATA BUILDERS
// ══════════════════════════════════════════════════════════════

// Read the Rating Overrides tab → set of lowercased emails whose rating is
// manually locked. Missing tab / malformed rows are treated as "nothing locked".
// Returns the set of lock KEYS — each row keyed by its stable urid when present,
// else by email (transition fallback). buildContacts checks both a contact's
// urid and its email against this set.
export async function buildRatingOverrides(): Promise<Set<string>> {
  const rows = await fetchSheetTab(TAB_NAMES.ratingOverrides).catch(() => [] as string[][]);
  if (rows.length < 2) return new Set();
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  const lockedIdx = headers.indexOf("locked");
  if (lockedIdx === -1 || (emailIdx === -1 && uridIdx === -1)) return new Set();
  const locked = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const urid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const email = emailIdx !== -1 ? (rows[i][emailIdx] || "").trim().toLowerCase() : "";
    const key = urid || email;
    if (!key) continue;
    const isLocked = (rows[i][lockedIdx] || "").trim().toLowerCase() === "true";
    if (isLocked) locked.add(key);
    else locked.delete(key); // a later FALSE row clears an earlier lock
  }
  return locked;
}

// Read the Field Provenance tab → email → { field: "user" | "apollo" }.
// Append-only log; the latest row for an (email, field) pair wins.
// Map keyed by each row's stable urid when present, else email (transition
// fallback). Lookups (buildContacts, mergeContactFields) merge a contact's
// urid-keyed and email-keyed records so nothing is lost mid-migration.
export async function buildFieldProvenance(): Promise<
  Map<string, Record<string, "user" | "apollo">>
> {
  const rows = await fetchSheetTab(TAB_NAMES.fieldProvenance).catch(() => [] as string[][]);
  const map = new Map<string, Record<string, "user" | "apollo">>();
  if (rows.length < 2) return map;
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  const fieldIdx = headers.indexOf("field");
  const sourceIdx = headers.indexOf("source");
  if (fieldIdx === -1 || sourceIdx === -1 || (emailIdx === -1 && uridIdx === -1)) return map;
  for (let i = 1; i < rows.length; i++) {
    const urid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const email = emailIdx !== -1 ? (rows[i][emailIdx] || "").trim().toLowerCase() : "";
    const key = urid || email;
    const field = (rows[i][fieldIdx] || "").trim();
    const source = (rows[i][sourceIdx] || "").trim().toLowerCase();
    if (!key || !field || (source !== "user" && source !== "apollo")) continue;
    const rec = map.get(key) || {};
    rec[field] = source;
    map.set(key, rec);
  }
  return map;
}


/**
 * Give every contact row with a blank URID a new unique ID. Writes only blank
 * ID cells, in small batches; safe to repeat. Returns the fresh rows.
 */
export async function fillMissingUrids(tab: string): Promise<{ filled: number }> {
  await ensureColumn(tab, "URID");
  const rows = await fetchSheetTab(tab, true);
  if (rows.length < 2) return { filled: 0 };
  const uridCol = (rows[0] || []).map((h) => h.trim().toLowerCase()).indexOf("urid");
  if (uridCol === -1) return { filled: 0 };
  const fills = planMissingUrids(rows, uridCol);
  for (let i = 0; i < fills.length; i += 200) {
    const batch = fills.slice(i, i + 200);
    await updateSheetCells(tab, batch.map((f) => ({ range: `${colLetters(uridCol)}${f.row}`, value: f.urid })));
  }
  return { filled: fills.length };
}

/** Self-heal on read: if any populated row lacks a URID, fill blanks and re-read. */
async function fetchTabWithUrids(tab: string): Promise<string[][]> {
  const rows = await fetchSheetTab(tab);
  const col = (rows[0] || []).map((h) => h.trim().toLowerCase()).indexOf("urid");
  if (col === -1 || planMissingUrids(rows, col, () => "x").length === 0) return rows;
  try {
    await fillMissingUrids(tab);
    return await fetchSheetTab(tab, true);
  } catch (e) {
    console.error(`URID self-heal failed for ${tab}`, e);
    return rows;
  }
}

export async function buildContacts(): Promise<Contact[]> {
  const [
    contactRows,
    eventRows,
    introRows,
    interactionRows,
    lockedEmails,
    provenance,
    portfolioCompanies,
  ] = await Promise.all([
    fetchTabWithUrids(TAB_NAMES.contacts),
    fetchSheetTab(TAB_NAMES.events).catch(() => [] as string[][]),
    fetchSheetTab(TAB_NAMES.portcoIntros).catch(() => [] as string[][]),
    fetchSheetTab(TAB_NAMES.interactions).catch(() => [] as string[][]),
    buildRatingOverrides(),
    buildFieldProvenance(),
    buildPortfolioCompanies().catch(() => [] as PortfolioCompany[]),
  ]);

  const portCoMap = buildPortCoCanonicalMap(portfolioCompanies.map((p) => p.name));

  const rawContacts = mapRows<Record<string, string>>(contactRows, CONTACT_COLS).map((r, i) =>
    // Column A of the Contacts tab is the contact name. If its header ever gets
    // mislabeled (it shipped as a second "Source" once), fall back to the raw
    // first cell so names never render blank on the Network page.
    r.name ? r : { ...r, name: (contactRows[i + 1]?.[0] || "").trim() },
  );
  // Prospecting-flagged people share the Contacts tab but are not part of the Network.
  // Archived merge copies ("Merged") are hidden; their history shows on the main record.
  const networkContacts = rawContacts.filter((r) => !isProspectStatus(r.temperature || "") && !isMergedStatus(r.temperature || ""));

  // Rows stamped "Removed At" are unlinked (append-only removal) — never shown.
  const rawEvents = mapRows<Record<string, string>>(eventRows, EVENT_COLS).filter((r) => !r.removedAt);
  const rawIntros = mapRows<Record<string, string>>(introRows, PORTCO_INTRO_COLS).map((r) =>
    // Self-heal a mislabeled header on the PortCos Introduced tab (the email
    // column has shipped titled "Engagement Source" before). Without this the
    // intro rows never join to a contact and every PortCo metric reads zero.
    !r.email && (r.source || "").includes("@") ? { ...r, email: r.source, source: "" } : r,
  );

  const rawInteractions = mapRows<Record<string, string>>(interactionRows, INTERACTION_COLS);

  // Children join to a contact by stable urid when present, else by email
  // (transition fallback). Each child row lands in exactly ONE bucket, so a
  // contact's rows are the union of its urid-bucket and email-bucket (no dupes).
  const events = splitByParent(rawEvents);
  const intros = splitByParent(rawIntros);
  const interactionsByParent = splitByParent(rawInteractions);

  return networkContacts.map((c, idx) => {
    const email = c.email || "";
    const emailKeys = email
      .split(/[;,]/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@"));
    const uridKey = (c.urid || "").trim().toLowerCase();
    // URIDs of records merged into this one: their history joins here too.
    const mergedKeys = splitIds(c.mergedUrids || "", /[,;\s]+/).map((u) => u.toLowerCase());
    // Gather child rows by urid and by ANY of the contact's emails (Notes sync
    // writes the primary address; multi-email Contacts must still find them).
    const gather = (g: ParentBuckets) => {
      const out: Record<string, string>[] = [];
      const seen = new Set<string>();
      const add = (rows: Record<string, string>[]) => {
        for (const r of rows) {
          const sig = `${r.date || ""}|${r.summary || r.eventName || r.portcoName || ""}|${r.sourceRef || ""}|${r.email || ""}|${r.type || ""}`;
          if (seen.has(sig)) continue;
          seen.add(sig);
          out.push(r);
        }
      };
      if (uridKey) add(g.byUrid[uridKey] || []);
      for (const m of mergedKeys) add(g.byUrid[m] || []);
      for (const e of emailKeys) add(g.byEmail[e] || []);
      return out;
    };
    const contactEvents = gather(events);
    const contactIntros = gather(intros);
    const contactInteractions = gather(interactionsByParent);

    const eventsAttended = contactEvents
      .filter((e) => (e.type || "attended").toLowerCase() === "attended")
      .map((e) => e.eventName);
    const eventsInvited = contactEvents
      .filter((e) => (e.type || "").toLowerCase() === "invited")
      .map((e) => e.eventName);

    const portCoIntros = [
      ...new Set(
        contactIntros
          .map((i) => canonicalizePortCo(i.portcoName || "", portCoMap))
          .filter(Boolean),
      ),
    ];
    // Merge duplicate (contact, portco) intro rows into one engagement with a
    // union of sources — multi-select + sync can both contribute.
    const engByPortco = new Map<string, { portco: string; date: string; sources: EngagementSource[] }>();
    for (const i of contactIntros) {
      const portco = canonicalizePortCo(i.portcoName || "", portCoMap);
      if (!portco) continue;
      const key = portco.toLowerCase();
      const parsed = parseEngagementSources(i.source);
      const existing = engByPortco.get(key);
      if (!existing) {
        engByPortco.set(key, { portco, date: i.date || "", sources: parsed });
      } else {
        existing.sources = mergeEngagementSources(existing.sources, parsed);
        if ((i.date || "") > (existing.date || "")) existing.date = i.date || "";
      }
    }
    const portCoEngagements = [...engByPortco.values()];

    const interactions: Interaction[] = contactInteractions
      .map((i, iIdx) => ({
        id: `i-${idx}-${iIdx}`,
        date: parseToIsoDate(i.date) || i.date || "",
        type: normalizeInteractionType(i.type),
        summary: i.summary || "",
        isFollowUp: i.isFollowUp?.toLowerCase() === "true",
        followUpComplete: i.followUpComplete?.toLowerCase() === "true",
        followUpDue: parseToIsoDate(i.followUpDue) || "",
        sourceRef: i.sourceRef || undefined,
        owner: i.owner || undefined,
      }))
      // Newest first so the Interaction Trail and lastContact stay current after sync.
      .sort((a, b) => compareIsoDatesDesc(a.date, b.date));

    // Follow-up pending: either from Notes tab or from Contact's Follow Up Flag
    const followUpFromNotes = interactions.some((i) => i.isFollowUp && !i.followUpComplete);
    const followUpFromFlag = c.followUpFlag?.toLowerCase() === "true";
    const followUpPending = followUpFromNotes || followUpFromFlag;

    // Areas of interest: use the manual sheet value when present (override),
    // otherwise infer from title + company (rule-based auto-fill).
    const manualAreas = (c.areasOfInterest || "")
      .split(/[;,]/)
      .map((a) => a.trim())
      .filter(Boolean);
    const areasOfInterest =
      manualAreas.length > 0
        ? manualAreas
        : inferInterestAreas(c.title || "", c.company || "", c.sector || "");

    // Map "Relationship Status" to Temperature
    const rawTemp = (c.temperature || "").trim();
    const temperature: Temperature =
      rawTemp === "Council" || rawTemp === "Hot" || rawTemp === "Warm" || rawTemp === "Cold"
        ? rawTemp
        : "Cold";

    // Last activity = most recent Notes timestamp (not Date Added).
    const latestInteractionDate = interactions[0]?.date || "";

    const contact: Contact = {
      // Stable identity: the urid is the id when present, so the client key is
      // stable across edits/reorders. Falls back to the index for unmigrated rows.
      id: c.urid || `c-${idx}`,
      urid: c.urid || undefined,
      name: c.name || "",
      title: c.title || "",
      company: c.company || "",
      email,
      phone: c.phone || "",
      address: "",
      prime: canonicalOwnerName(c.prime),
      sector: c.sector || "",
      areasOfInterest,
      primaryArea: c.primaryArea || undefined,
      temperature,
      portCoIntros,
      portCoEngagements,
      eventsAttended: [...new Set(eventsAttended.filter(Boolean))],
      // Invited and attended stay separate — do not invent invites from attendance.
      eventsInvited: [...new Set(eventsInvited.filter(Boolean))],
      interactions,
      lastContact: latestInteractionDate || c.dateAdded || "",
      dateAdded: c.dateAdded || "",
      followUpPending,
      location: c.location || "",
      linkedinUrl: c.linkedinUrl || "",
      contactType: c.contactType || "",
      // Canonical origin — blank/legacy values backfill to "Manual Entry".
      source: normalizeSource(c.source),
      sourceContext: c.sourceContext || "",
      campaign: (c.campaign || "").trim(),
      campaignEvent: (c.campaignEvent || "").trim(),
      portcoTags: (c.portcoTags || "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      techStack: c.techStack || "",
      apolloEnriched: /^(true|yes|1)$/i.test((c.apolloEnriched || "").trim()),
      apolloEnrichedDate: (c.apolloEnrichedDate || "").trim() || undefined,
    };
    // Attach the live activity score and whether the rating is manually locked.
    // Lock + provenance match on urid first, then any of the contact's emails.
    const emailKey = emailKeys[0] || "";
    contact.activityScore = scoreContact(contact).score;
    contact.ratingLocked =
      (!!uridKey && lockedEmails.has(uridKey)) || emailKeys.some((e) => lockedEmails.has(e));
    let provMerged: Record<string, "user" | "apollo"> | undefined;
    for (const e of emailKeys) {
      const p = provenance.get(e);
      if (p) provMerged = { ...p, ...provMerged };
    }
    const provByUrid = uridKey ? provenance.get(uridKey) : undefined;
    if (provByUrid) provMerged = { ...provMerged, ...provByUrid };
    contact.fieldProvenance = provMerged;
    return contact;
  });
}

// ══════════════════════════════════════════════════════════════
// AUTOMATIC NETWORK SCORECARD
// ══════════════════════════════════════════════════════════════

export interface RatingChange {
  email: string;
  name: string;
  from: string;
  to: string;
  score: number;
}

export interface RecalcResult {
  scanned: number;
  updated: number;
  skippedLocked: number;
  changes: RatingChange[];
}

// Upsert a manual lock row in the Rating Overrides tab. Matched by stable urid
// when available, else email; the urid is stamped so future reads key on it.
async function setRatingOverride(
  email: string,
  urid: string | undefined,
  locked: boolean,
  tier: string,
  timestamp: string,
): Promise<void> {
  await ensureTab(TAB_NAMES.ratingOverrides, RATING_OVERRIDE_HEADERS);
  await ensureColumn(TAB_NAMES.ratingOverrides, "URID");
  const rows = await fetchSheetTab(TAB_NAMES.ratingOverrides);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  const target = email.trim().toLowerCase();
  const uridKey = (urid || "").trim().toLowerCase();
  // Header-aware row so it aligns regardless of column order.
  const valueByHeader: Record<string, string> = {
    email,
    locked: locked ? "TRUE" : "FALSE",
    tier,
    updated: timestamp,
    urid: urid || "",
  };
  const newRow = headers.map((h) => valueByHeader[h] ?? "");
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const rowEmail = emailIdx !== -1 ? (rows[i][emailIdx] || "").trim().toLowerCase() : "";
    const match = (uridKey && rowUrid === uridKey) || (!!target && rowEmail === target);
    if (match) {
      await writeSheetRow(TAB_NAMES.ratingOverrides, i + 1, newRow);
      return;
    }
  }
  await appendSheetRow(TAB_NAMES.ratingOverrides, newRow);
}

// Legacy endpoint is deliberately inert: relationship ratings are manual-only.
export async function recalculateRatings(): Promise<RecalcResult> {
  return { scanned: 0, updated: 0, skippedLocked: 0, changes: [] };
}

/** Every usable address from a multi-email cell (lowercased). */
export function sheetEmails(email: string): string[] {
  return (email || "")
    .split(/[;,]/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@"));
}

/**
 * Stamp Contacts "Follow Up Flag" = TRUE for the given emails (case-insensitive).
 * Used when event attendees are uploaded/tagged so post-event outreach isn't missed.
 * Idempotent — already-TRUE cells stay TRUE; missing emails are skipped.
 */
export async function flagContactsForFollowUp(emails: string[]): Promise<{ updated: number }> {
  const wanted = new Set(emails.flatMap((e) => sheetEmails(e)).filter(Boolean));
  if (wanted.size === 0) return { updated: 0 };

  await ensureColumn(TAB_NAMES.contacts, "Follow Up Flag");
  const rows = await fetchSheetTab(TAB_NAMES.contacts).catch(() => [] as string[][]);
  if (rows.length < 2) return { updated: 0 };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const flagIdx = headers.indexOf("follow up flag");
  if (emailIdx === -1 || flagIdx === -1) return { updated: 0 };

  const updates: { range: string; value: string }[] = [];
  for (let i = 1; i < rows.length; i++) {
    const addrs = sheetEmails(rows[i][emailIdx] || "");
    if (!addrs.some((e) => wanted.has(e))) continue;
    const cur = (rows[i][flagIdx] || "").trim().toLowerCase();
    if (cur === "true") continue;
    updates.push({ range: `${colLetters(flagIdx)}${i + 1}`, value: "TRUE" });
  }
  if (updates.length > 0) await updateSheetCells(TAB_NAMES.contacts, updates);
  return { updated: updates.length };
}

// Manually set a contact's rating. This LOCKS the contact so the automatic
// scorecard won't override it, and logs the change.
export async function setContactRating(
  email: string,
  tier: Temperature,
  urid?: string,
  expected?: Temperature,
): Promise<{ success: boolean }> {
  const rows = await fetchSheetTab(TAB_NAMES.contacts, true);
  if (rows.length < 2) return { success: false };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  const statusIdx = headers.indexOf("relationship status");
  const nameIdx = headers.indexOf("name");
  if (emailIdx === -1 || statusIdx === -1) {
    throw new Error("Contacts tab is missing the Email or Relationship Status column");
  }

  const target = email.trim().toLowerCase();
  const uridKey = (urid || "").trim().toLowerCase();
  const matches = rows.slice(1).filter(r => uridKey ? (r[uridIdx] || "").trim().toLowerCase() === uridKey : (r[emailIdx] || "").trim().toLowerCase() === target);
  if (matches.length !== 1) return { success: false };
  const ts = new Date().toISOString();
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const rowEmail = (rows[i][emailIdx] || "").trim().toLowerCase();
    const match = uridKey ? rowUrid === uridKey : !!target && rowEmail === target;
    if (!match) continue;
    const rowUridVal = uridIdx !== -1 ? rows[i][uridIdx] || "" : "";
    const prev = (rows[i][statusIdx] || "").trim();
    const normalized = ({ council: "Council", hot: "Hot", warm: "Warm", cold: "Cold" } as Record<string, Temperature>)[prev.toLowerCase()] || "Cold";
    if (expected && expected !== normalized) return { success: false };
    if (normalized === tier) return { success: true };
    await updateSheetCell(TAB_NAMES.contacts, `${colLetters(statusIdx)}${i + 1}`, tier);
    await setRatingOverride(rows[i][emailIdx] || email, rowUridVal || urid, true, tier, ts);
    await ensureTab(TAB_NAMES.ratingHistory, RATING_HISTORY_HEADERS);
    await appendSheetRow(TAB_NAMES.ratingHistory, [
      ts,
      email,
      nameIdx !== -1 ? rows[i][nameIdx] || "" : "",
      prev,
      tier,
      "",
      "manual",
      "Manual override",
    ]);
    return { success: true };
  }
  return { success: false };
}

// Legacy automatic-mode requests cannot change ratings or enable automation.
export async function clearContactRatingOverride(_email: string, _urid?: string): Promise<{ success: boolean }> {
  return { success: false };
}

// ══════════════════════════════════════════════════════════════
// NON-DESTRUCTIVE CONTACT MERGE (Apollo enrichment + manual edits)
// ══════════════════════════════════════════════════════════════

// Editable contact fields → their Contacts sheet column header.
const MERGE_FIELD_HEADERS: Record<string, string> = {
  name: "name",
  title: "role",
  company: "company",
  email: "email",
  phone: "phone number",
  location: "location",
  linkedinUrl: "linkedin",
  prime: "relationship prime",
  sector: "industry category",
  contactType: "contact type",
  areasOfInterest: "areas of interest",
  source: "source",
  sourceContext: "source context",
  headline: "headline",
  employmentHistory: "employment history",
  techStack: "tech stack",
  apolloEnriched: "apollo enriched",
  apolloEnrichedDate: "apollo enriched date",
};

export interface MergeResult {
  success: boolean;
  written: string[]; // fields actually written
  skipped: string[]; // fields left untouched (protected or unchanged)
}

// Single merge path for both human edits and Apollo enrichment.
//   source "user"   → human intent: writes every provided field, stamps "user".
//   source "apollo" → fill-only & non-destructive: writes a field only when it's
//                     empty, or when it was previously apollo-sourced and the
//                     value changed. Never overwrites a user-edited field, and
//                     never clobbers a non-empty legacy value of unknown origin.
export async function mergeContactFields(
  email: string,
  fields: Record<string, string | undefined>,
  source: "user" | "apollo",
  urid?: string,
): Promise<MergeResult> {
  if (fields.prime !== undefined) fields = { ...fields, prime: canonicalOwnerName(fields.prime) };
  // A human edit may target a column that doesn't exist on older sheets
  // (e.g. "Contact Type", "Areas of Interest"); create it first. Idempotent.
  // Columns that may not exist on older sheets. Created for both sources so that
  // unattended Apollo enrichment (source "apollo") can also fill Headline /
  // Employment History, which older sheets won't have.
  for (const field of Object.keys(fields)) {
    if (
      (field === "contactType" ||
        field === "areasOfInterest" ||
        field === "source" ||
        field === "sourceContext" ||
        field === "headline" ||
        field === "employmentHistory" ||
        field === "linkedinUrl" ||
        field === "techStack" ||
        field === "apolloEnriched" ||
        field === "apolloEnrichedDate") &&
      fields[field] !== undefined
    ) {
      if (
        source === "user" ||
        field === "headline" ||
        field === "employmentHistory" ||
        field === "techStack" ||
        field === "apolloEnriched" ||
        field === "apolloEnrichedDate"
      ) {
        await ensureColumn(TAB_NAMES.contacts, MERGE_FIELD_HEADERS[field]);
      }
    }
  }

  // A portfolio-company employer always sets sector "Portfolio" (overrides any
  // Apollo-provided industry), mirroring addContactRow.
  if (fields.sector !== undefined && fields.company) {
    const portfolioSector = await resolvePortfolioSector(fields.company);
    if (portfolioSector) fields = { ...fields, sector: portfolioSector };
  }

  // Canonicalize a LinkedIn URL before it's written, so edits + Apollo enrichment
  // store the same normalized form as fresh adds.
  if (fields.linkedinUrl !== undefined) {
    fields = { ...fields, linkedinUrl: normalizeLinkedinUrl(fields.linkedinUrl) };
  }

  const rows = await fetchSheetTab(TAB_NAMES.contacts);
  if (rows.length < 2) return { success: false, written: [], skipped: [] };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  if (emailIdx === -1) throw new Error("Contacts tab is missing the Email column");

  const provenance = await buildFieldProvenance();
  const target = email.trim().toLowerCase();
  const uridKey = (urid || "").trim().toLowerCase();
  // Provenance can live under either key mid-migration; merge so urid (newer) wins.
  const prov = {
    ...(provenance.get(target) || {}),
    ...(uridKey ? provenance.get(uridKey) || {} : {}),
  };
  const ts = new Date().toISOString();

  const written: string[] = [];
  const skipped: string[] = [];

  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const rowEmail = (rows[i][emailIdx] || "").trim().toLowerCase();
    const match = (uridKey && rowUrid === uridKey) || (!!target && rowEmail === target);
    if (!match) continue;
    const rowUridVal = uridIdx !== -1 ? rows[i][uridIdx] || "" : "";

    const cellUpdates: { range: string; value: string }[] = [];
    const provStamps: string[][] = [];

    for (const [field, rawValue] of Object.entries(fields)) {
      if (rawValue === undefined) continue;
      const header = MERGE_FIELD_HEADERS[field];
      const colIdx = header ? headers.indexOf(header) : -1;
      if (colIdx === -1) {
        skipped.push(field);
        continue;
      }
      const value = rawValue;
      const current = (rows[i][colIdx] || "").trim();

      let shouldWrite = false;
      if (source === "user") {
        shouldWrite = true; // human intent always wins
      } else {
        // Apollo: fill-only / non-destructive.
        if (prov[field] === "user")
          shouldWrite = false; // protected
        else if (current === "")
          shouldWrite = true; // fill empty
        else if (prov[field] === "apollo" && current !== value)
          shouldWrite = true; // refresh apollo value
        else shouldWrite = false; // non-empty legacy or unchanged → leave it
      }

      if (!shouldWrite) {
        skipped.push(field);
        continue;
      }
      cellUpdates.push({ range: `${colLetters(colIdx)}${i + 1}`, value });
      // Provenance row: ["Email", "Field", "Source", "Updated", "URID"].
      provStamps.push([rows[i][emailIdx], field, source, ts, rowUridVal || urid || ""]);
      written.push(field);
    }

    if (cellUpdates.length > 0) {
      await updateSheetCells(TAB_NAMES.contacts, cellUpdates);
      await ensureTab(TAB_NAMES.fieldProvenance, FIELD_PROVENANCE_HEADERS);
      await ensureColumn(TAB_NAMES.fieldProvenance, "URID");
      await appendSheetRows(TAB_NAMES.fieldProvenance, provStamps);
    }
    return { success: true, written, skipped };
  }

  return { success: false, written: [], skipped: [] };
}

export interface BulkMergeUpdate {
  email: string;
  urid?: string;
  fields: Record<string, string | undefined>;
}

// Batched multi-contact version of mergeContactFields: reads the Contacts tab
// ONCE, applies the same fill/overwrite semantics per row, and commits every
// change in a single write. Used by the bulk actions (Apollo enrich, interest
// inference, tech-stack load) so N contacts cost ~one sheet read + one write
// instead of N of each. Same rules as mergeContactFields: source "user" always
// writes; "apollo" is fill-only and never clobbers a human-edited field. A
// portfolio-company employer still forces sector "Portfolio".
export async function bulkMergeContactFields(
  updates: BulkMergeUpdate[],
  source: "user" | "apollo",
  // When true, write a field only if the sheet cell is currently empty (never
  // clobber an existing value), while still stamping provenance as `source`.
  // Used to persist auto-inferred values (e.g. interest areas) without
  // overwriting anything a human curated.
  fillEmptyOnly = false,
): Promise<{ updated: number; written: number }> {
  if (updates.length === 0) return { updated: 0, written: 0 };

  // Create any columns that may not exist on older sheets, once up front (must
  // happen before the header row is read below).
  const allFields = new Set<string>();
  for (const u of updates) for (const f of Object.keys(u.fields)) allFields.add(f);
  const ensurable = [
    "contactType",
    "areasOfInterest",
    "source",
    "sourceContext",
    "headline",
    "employmentHistory",
    "techStack",
    "apolloEnriched",
    "apolloEnrichedDate",
  ];
  for (const f of ensurable) {
    if (allFields.has(f)) await ensureColumn(TAB_NAMES.contacts, MERGE_FIELD_HEADERS[f]);
  }

  const rows = await fetchSheetTab(TAB_NAMES.contacts);
  if (rows.length < 2) return { updated: 0, written: 0 };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  if (emailIdx === -1) throw new Error("Contacts tab is missing the Email column");

  // Row lookup maps (stable urid first, then email).
  const rowByEmail = new Map<string, number>();
  const rowByUrid = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    const e = (rows[i][emailIdx] || "").trim().toLowerCase();
    if (e && !rowByEmail.has(e)) rowByEmail.set(e, i);
    const u = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if (u && !rowByUrid.has(u)) rowByUrid.set(u, i);
  }

  const provenance = await buildFieldProvenance();
  const ts = new Date().toISOString();
  const cellUpdates: { range: string; value: string }[] = [];
  const provStamps: string[][] = [];
  const changedRows = new Set<number>();

  for (const upd of updates) {
    const emailKey = (upd.email || "").trim().toLowerCase();
    const uridKey = (upd.urid || "").trim().toLowerCase();
    const i =
      (uridKey ? rowByUrid.get(uridKey) : undefined) ??
      (emailKey ? rowByEmail.get(emailKey) : undefined);
    if (i === undefined) continue;

    let fields = upd.fields;
    // Portfolio-company employer forces sector "Portfolio".
    if (fields.sector !== undefined && fields.company) {
      const portfolioSector = await resolvePortfolioSector(fields.company);
      if (portfolioSector) fields = { ...fields, sector: portfolioSector };
    }

    const prov = {
      ...(emailKey ? provenance.get(emailKey) || {} : {}),
      ...(uridKey ? provenance.get(uridKey) || {} : {}),
    };
    const rowUridVal = uridIdx !== -1 ? rows[i][uridIdx] || "" : "";

    for (const [field, rawValue] of Object.entries(fields)) {
      if (rawValue === undefined) continue;
      const header = MERGE_FIELD_HEADERS[field];
      const colIdx = header ? headers.indexOf(header) : -1;
      if (colIdx === -1) continue;
      const value = rawValue;
      const current = (rows[i][colIdx] || "").trim();

      let shouldWrite = false;
      if (fillEmptyOnly) {
        shouldWrite = current === "";
      } else if (source === "user") {
        shouldWrite = true;
      } else if (prov[field] === "user") {
        shouldWrite = false;
      } else if (current === "") {
        shouldWrite = true;
      } else if (prov[field] === "apollo" && current !== value) {
        shouldWrite = true;
      }
      if (!shouldWrite) continue;

      cellUpdates.push({ range: `${colLetters(colIdx)}${i + 1}`, value });
      provStamps.push([rows[i][emailIdx], field, source, ts, rowUridVal || upd.urid || ""]);
      changedRows.add(i);
    }
  }

  if (cellUpdates.length > 0) {
    await updateSheetCells(TAB_NAMES.contacts, cellUpdates);
    await ensureTab(TAB_NAMES.fieldProvenance, FIELD_PROVENANCE_HEADERS);
    await ensureColumn(TAB_NAMES.fieldProvenance, "URID");
    await appendSheetRows(TAB_NAMES.fieldProvenance, provStamps);
  }

  return { updated: changedRows.size, written: cellUpdates.length };
}

// ── Rating transitions (network progression, #9) ─────────────

export interface RatingTransition {
  from: string;
  to: string;
  ts: string; // ISO timestamp from the Rating History row
}

// Read the Rating History tab → individual rating-change events. Used by the
// dashboard to count cold→warm / warm→hot etc. over a window.
export async function buildRatingTransitions(): Promise<RatingTransition[]> {
  const rows = await fetchSheetTab(TAB_NAMES.ratingHistory).catch(() => [] as string[][]);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const prevIdx = headers.indexOf("previous");
  const newIdx = headers.indexOf("new");
  const tsIdx = headers.indexOf("timestamp");
  if (newIdx === -1) return [];
  const out: RatingTransition[] = [];
  for (let i = 1; i < rows.length; i++) {
    const from = (rows[i][prevIdx] ?? "").trim();
    const to = (rows[i][newIdx] ?? "").trim();
    if (!to || from === to) continue;
    out.push({ from: from || "(new)", to, ts: tsIdx !== -1 ? (rows[i][tsIdx] ?? "") : "" });
  }
  return out;
}

// ── Event synopsis (#3) ──────────────────────────────────────

// Read the Event Synopsis tab → { eventNameLower: synopsis }. Latest row wins.
export async function buildEventSynopses(): Promise<Record<string, string>> {
  const rows = await fetchSheetTab(TAB_NAMES.eventSynopsis).catch(() => [] as string[][]);
  const out: Record<string, string> = {};
  if (rows.length < 2) return out;
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const nameIdx = headers.indexOf("event name");
  const synIdx = headers.indexOf("synopsis");
  if (nameIdx === -1 || synIdx === -1) return out;
  for (let i = 1; i < rows.length; i++) {
    const name = (rows[i][nameIdx] || "").trim().toLowerCase();
    if (!name) continue;
    out[name] = rows[i][synIdx] || ""; // later row overwrites earlier
  }
  return out;
}

// Append a synopsis row for an event (last-wins on read).
export async function setEventSynopsis(eventName: string, synopsis: string): Promise<void> {
  await ensureTab(TAB_NAMES.eventSynopsis, EVENT_SYNOPSIS_HEADERS);
  await appendSheetRow(TAB_NAMES.eventSynopsis, [
    eventName.trim(),
    synopsis,
    new Date().toISOString(),
  ]);
}

// ── CSV import: dedup + history ──────────────────────────────

export interface ImportResultInput {
  importId: string;
  filename: string;
  source: string; // "bulk_upload" | "smart_paste"
  totalRows: number;
  imported: number;
  duplicates: number;
  invalid: number;
  enriched: number;
  failed: number;
}

export interface ImportHistoryRow extends Omit<ImportResultInput, "totalRows"> {
  timestamp: string;
  totalRows: number;
}

// Fresh set of existing contact emails (lowercased), read at commit time so a
// re-import in the same session can't double-create rows the client snapshot
// doesn't know about yet (idempotency).
export async function fetchContactEmails(): Promise<string[]> {
  const rows = await fetchSheetTab(TAB_NAMES.contacts, true);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  if (emailIdx === -1) return [];
  const out: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const e = (rows[i][emailIdx] || "").trim().toLowerCase();
    if (e) out.push(e);
  }
  return out;
}

export async function logImportResult(data: ImportResultInput): Promise<void> {
  await ensureTab(TAB_NAMES.importHistory, IMPORT_HISTORY_HEADERS);
  await appendSheetRow(TAB_NAMES.importHistory, [
    data.importId,
    new Date().toISOString(),
    data.filename,
    data.source,
    String(data.totalRows),
    String(data.imported),
    String(data.duplicates),
    String(data.invalid),
    String(data.enriched),
    String(data.failed),
  ]);
  // Also land in the unified Ops Log.
  await logOpsEvent({
    action: "import",
    source: data.source,
    status: data.failed > 0 ? (data.imported === 0 ? "error" : "warning") : "ok",
    summary: data.filename ? `Imported from ${data.filename}` : `Imported via ${data.source}`,
    records: data.imported,
    details: {
      importId: data.importId,
      totalRows: data.totalRows,
      duplicates: data.duplicates,
      invalid: data.invalid,
      enriched: data.enriched,
      failed: data.failed,
    },
    items: [
      data.filename ? `file: ${data.filename}` : `source: ${data.source}`,
      `imported=${data.imported}`,
      data.duplicates ? `duplicates=${data.duplicates}` : "",
      data.invalid ? `invalid=${data.invalid}` : "",
      data.enriched ? `enriched=${data.enriched}` : "",
      data.failed ? `failed=${data.failed}` : "",
    ].filter(Boolean),
  });
}

// Recent imports, newest first, for the Import History panel.
export async function buildImportHistory(limit = 25): Promise<ImportHistoryRow[]> {
  const rows = await fetchSheetTab(TAB_NAMES.importHistory).catch(() => [] as string[][]);
  if (rows.length < 2) return [];
  const num = (v: string) => Number(v || "0") || 0;
  const out: ImportHistoryRow[] = rows.slice(1).map((r) => ({
    importId: r[0] || "",
    timestamp: r[1] || "",
    filename: r[2] || "",
    source: r[3] || "",
    totalRows: num(r[4]),
    imported: num(r[5]),
    duplicates: num(r[6]),
    invalid: num(r[7]),
    enriched: num(r[8]),
    failed: num(r[9]),
  }));
  return out.reverse().slice(0, limit);
}

// All logged outreach emails (newest first) — surfaced on Event/PortCo views.
export async function buildEmailActivity(): Promise<EmailActivityRecord[]> {
  const rows = await fetchSheetTab(TAB_NAMES.emailActivity).catch(() => [] as string[][]);
  if (rows.length < 2) return [];
  const out: EmailActivityRecord[] = rows.slice(1).map((r) => ({
    contactEmail: r[0] || "",
    timestamp: r[1] || "",
    subject: r[2] || "",
    type: r[3] || "",
    linkedPortco: r[4] || "",
    linkedEvent: r[5] || "",
  }));
  return out.reverse();
}

// Record a sent email with its type + linked portco/event for activity tracking.
export async function logEmailActivity(data: {
  contactEmail: string;
  subject: string;
  emailType: string;
  linkedPortco?: string;
  linkedEvent?: string;
}): Promise<void> {
  await ensureTab(TAB_NAMES.emailActivity, EMAIL_ACTIVITY_HEADERS);
  await appendSheetRow(TAB_NAMES.emailActivity, [
    data.contactEmail,
    new Date().toISOString(),
    data.subject,
    data.emailType,
    data.linkedPortco || "",
    data.linkedEvent || "",
  ]);
}

// Archive the full Apollo payload so nothing is ever lost (mirrors apollo_raw).
export async function storeApolloRaw(email: string, payload: unknown): Promise<void> {
  await ensureTab(TAB_NAMES.apolloRaw, APOLLO_RAW_HEADERS);
  await appendSheetRow(TAB_NAMES.apolloRaw, [
    email,
    new Date().toISOString(),
    JSON.stringify(payload ?? null),
  ]);
}

// Bulk-edit one profile field across many contacts (matched by email), in a
// single batched write. Setting "status" also locks each contact's rating from
// the automatic scorecard and logs the change, consistent with a manual edit.
const BULK_FIELD_HEADERS: Record<BulkEditField, string> = {
  status: "relationship status",
  location: "location",
  sector: "industry category",
  prime: "relationship prime",
  title: "role",
  company: "company",
  contactType: "contact type",
  areasOfInterest: "areas of interest",
  primaryArea: "primary area of interest",
  source: "source",
};

export async function bulkUpdateContacts(
  emails: string[],
  field: BulkEditField,
  value: string,
): Promise<{ updated: number; skippedPortCo?: number }> {
  const header = BULK_FIELD_HEADERS[field];
  if (!header) throw new Error(`Unsupported bulk-edit field: ${field}`);
  if (field === "prime") value = canonicalOwnerName(value);

  // Make sure the target column exists (e.g. "Contact Type" on older sheets).
  // Idempotent — a no-op when the column is already present.
  await ensureColumn(TAB_NAMES.contacts, header);

  const rows = await fetchSheetTab(TAB_NAMES.contacts);
  if (rows.length < 2) return { updated: 0 };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const uridIdx = headers.indexOf("urid");
  const colIdx = headers.indexOf(header);
  const nameIdx = headers.indexOf("name");
  if (emailIdx === -1 || colIdx === -1) {
    throw new Error(`Contacts tab is missing the Email or "${header}" column`);
  }

  const wanted = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  // PortCo people aren't rated, so a bulk rating (status) change never writes one onto them.
  let portcoRow: ((row: string[]) => boolean) | null = null;
  if (field === "status") {
    const { portcoKeys } = await import("@/lib/portco-contacts");
    const { isPortCoRecord } = await import("@/lib/contact-kind");
    const keys = portcoKeys((await buildPortfolioCompanies().catch(() => [] as PortfolioCompany[])).map((p) => p.name));
    const at = (row: string[], name: string) => { const i = headers.indexOf(name); return i === -1 ? "" : row[i] || ""; };
    portcoRow = (row) => isPortCoRecord({ contactType: at(row, "contact type"), company: at(row, "company"), sector: at(row, "industry category") }, keys);
  }
  let skippedPortCo = 0;
  const col = colLetters(colIdx);
  const ts = new Date().toISOString();
  const cellUpdates: { range: string; value: string }[] = [];
  const overrideRows: string[][] = [];
  const historyRows: string[][] = [];

  for (let i = 1; i < rows.length; i++) {
    const e = (rows[i][emailIdx] || "").trim().toLowerCase();
    if (!wanted.has(e)) continue;
    if (portcoRow?.(rows[i])) { skippedPortCo++; continue; }
    const prev = (rows[i][colIdx] || "").trim();
    if (prev === value) continue;
    cellUpdates.push({ range: `${col}${i + 1}`, value });
    if (field === "status") {
      const name = nameIdx !== -1 ? rows[i][nameIdx] || "" : "";
      const rowUrid = uridIdx !== -1 ? rows[i][uridIdx] || "" : "";
      // Override row: ["Email", "Locked", "Tier", "Updated", "URID"].
      overrideRows.push([rows[i][emailIdx], "TRUE", value, ts, rowUrid]);
      historyRows.push([
        ts,
        rows[i][emailIdx],
        name,
        prev,
        value,
        "",
        "manual",
        "Bulk manual override",
      ]);
    }
  }

  if (cellUpdates.length === 0) return { updated: 0, skippedPortCo };
  await updateSheetCells(TAB_NAMES.contacts, cellUpdates);

  // Setting status by hand locks those contacts from the auto-scorecard.
  if (field === "status" && overrideRows.length > 0) {
    await ensureTab(TAB_NAMES.ratingOverrides, RATING_OVERRIDE_HEADERS);
    await ensureColumn(TAB_NAMES.ratingOverrides, "URID");
    await appendSheetRows(TAB_NAMES.ratingOverrides, overrideRows);
    await ensureTab(TAB_NAMES.ratingHistory, RATING_HISTORY_HEADERS);
    await appendSheetRows(TAB_NAMES.ratingHistory, historyRows);
  }

  return { updated: cellUpdates.length, skippedPortCo };
}

// Read the Target Outreach tab → { targetKey: OutreachAttempt[] } (newest first).
async function buildTargetOutreachMap(): Promise<Record<string, OutreachAttempt[]>> {
  const rows = await fetchSheetTab(TAB_NAMES.targetOutreach).catch(() => [] as string[][]);
  const out: Record<string, OutreachAttempt[]> = {};
  if (rows.length < 2) return out;
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const keyIdx = headers.indexOf("target key");
  const uridIdx = headers.indexOf("target urid");
  const dateIdx = headers.indexOf("date");
  const methodIdx = headers.indexOf("method");
  const summaryIdx = headers.indexOf("summary");
  const idIdx = headers.indexOf("id");
  const portcoIdx = headers.indexOf("portcos mentioned");
  if (keyIdx === -1 && uridIdx === -1) return out;
  for (let i = 1; i < rows.length; i++) {
    // Prefer the stable target urid; fall back to the legacy target key.
    const urid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const key = urid || (keyIdx !== -1 ? (rows[i][keyIdx] || "").trim().toLowerCase() : "");
    if (!key) continue;
    const attempt: OutreachAttempt = {
      id: (idIdx !== -1 ? rows[i][idIdx] : "") || `o-${i}`,
      date: (dateIdx !== -1 ? rows[i][dateIdx] : "") || "",
      method: (methodIdx !== -1 ? rows[i][methodIdx] : "") || "Note",
      summary: (summaryIdx !== -1 ? rows[i][summaryIdx] : "") || "",
      portcos: (portcoIdx !== -1 ? rows[i][portcoIdx] || "" : "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
    };
    (out[key] ||= []).push(attempt);
  }
  // Newest first within each target.
  for (const key of Object.keys(out)) {
    out[key].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }
  return out;
}

// Read the Target Strategy tab → { targetKey: ConnectionPlan } (latest row wins).
async function buildTargetStrategyMap(): Promise<Record<string, ConnectionPlan>> {
  const rows = await fetchSheetTab(TAB_NAMES.targetStrategy).catch(() => [] as string[][]);
  const out: Record<string, ConnectionPlan> = {};
  if (rows.length < 2) return out;
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const keyIdx = headers.indexOf("target key");
  const uridIdx = headers.indexOf("target urid");
  const planIdx = headers.indexOf("plan json");
  const updIdx = headers.indexOf("updated");
  if (planIdx === -1 || (keyIdx === -1 && uridIdx === -1)) return out;
  for (let i = 1; i < rows.length; i++) {
    // Prefer the stable target urid; fall back to the legacy target key.
    const urid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    const key = urid || (keyIdx !== -1 ? (rows[i][keyIdx] || "").trim().toLowerCase() : "");
    if (!key) continue;
    try {
      const plan = JSON.parse(rows[i][planIdx] || "{}") as ConnectionPlan;
      if (updIdx !== -1 && rows[i][updIdx]) plan.savedAt = rows[i][updIdx];
      out[key] = plan; // later row overwrites earlier
    } catch {
      /* skip malformed row */
    }
  }
  return out;
}

// Append one outreach attempt for a target (persisted to the Target Outreach tab).
// Updatable TargetLead field → Targets sheet column header (lowercased).
// "name" is handled separately (split across First/Last Name).
const TARGET_UPDATE_HEADERS: Record<string, string[]> = {
  title: ["role", "title"],
  company: ["company"],
  email: ["email"],
  phone: ["phone", "phone number"],
  location: ["location", "city"],
  linkedinUrl: ["linkedin", "linkedin url"],
  // Accept the header aliases used across sheet versions so a sector write
  // always lands in the real Sector column, wherever it sits.
  sector: ["sector", "sector focus", "focus area", "focus area(s)", "industry", "industry category"],
  stage: ["stage"],
  originSource: ["source"],
  notes: ["research purpose"],
  reasonSurfaced: ["reason surfaced"],
  campaign: ["campaign"],
  event: ["event", "event name"],
  portcoTags: ["portco tags", "portfolio tags"],
  dateAdded: ["date added"],
  lastContacted: ["last contacted"],
  followUpFlag: ["follow up flag"],
  followUpDue: ["follow up due"],
  prime: ["prime", "contact prime"],
};

// First matching header index for a field's alias list (-1 when absent).
function headerIdxFor(headers: string[], aliases: string[]): number {
  for (const a of aliases) {
    const idx = headers.indexOf(a);
    if (idx !== -1) return idx;
  }
  return -1;
}

// Update a target's row in the Targets tab, located by its stable key (email, or
// name|company). Writes only the provided fields, matched by header name so it's
// robust to column order. Returns whether a matching row was found and written.
export async function updateTargetFields(
  targetKey: string,
  fields: Record<string, string | undefined>,
  urid?: string,
): Promise<{ success: boolean }> {
  const key = (targetKey || "").trim().toLowerCase();
  const uridKey = (urid || "").trim().toLowerCase();
  if (!key && !uridKey) return { success: false };

  // Canonicalize a LinkedIn URL before writing (parity with contact writes).
  if (fields.linkedinUrl !== undefined) {
    fields = { ...fields, linkedinUrl: normalizeLinkedinUrl(fields.linkedinUrl) };
  }
  if (fields.prime !== undefined) fields = { ...fields, prime: canonicalOwnerName(fields.prime) };

  // Ensure columns that may not exist on older sheets (e.g. "Phone").
  if (fields.phone !== undefined) await ensureColumn(TAB_NAMES.targets, "Phone");
  if (fields.followUpFlag !== undefined) await ensureColumn(TAB_NAMES.targets, "Follow Up Flag");
  if (fields.followUpDue !== undefined) await ensureColumn(TAB_NAMES.targets, "Follow Up Due");

  const rows = await fetchSheetTab(TAB_NAMES.targets);
  if (rows.length < 2) return { success: false };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  const firstIdx = headers.indexOf("first name");
  const lastIdx = headers.indexOf("last name");
  const companyIdx = headers.indexOf("company");
  const emailIdx = headers.indexOf("email");

  // Locate by stable urid first (so editing email/name/company can't lose the
  // row), then fall back to the derived target key.
  let rowNum = -1;
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if (uridKey && rowUrid === uridKey) {
      rowNum = i + 1;
      break;
    }
    if (!uridKey) {
      const email = (emailIdx !== -1 ? rows[i][emailIdx] : "") || "";
      const name = [
        firstIdx !== -1 ? rows[i][firstIdx] || "" : "",
        lastIdx !== -1 ? rows[i][lastIdx] || "" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const company = (companyIdx !== -1 ? rows[i][companyIdx] : "") || "";
      if (targetKeyOf({ email, name, company }) === key) {
        rowNum = i + 1;
        break;
      }
    }
  }
  if (rowNum === -1) return { success: false };

  const updates: { range: string; value: string }[] = [];

  // Name → split across First Name / Last Name.
  if (fields.name !== undefined) {
    const parts = fields.name.trim().split(/\s+/).filter(Boolean);
    const first = parts[0] || "";
    const last = parts.slice(1).join(" ");
    if (firstIdx !== -1) updates.push({ range: `${colLetters(firstIdx)}${rowNum}`, value: first });
    if (lastIdx !== -1) updates.push({ range: `${colLetters(lastIdx)}${rowNum}`, value: last });
  }

  for (const [field, aliases] of Object.entries(TARGET_UPDATE_HEADERS)) {
    const val = fields[field];
    if (val === undefined) continue;
    const idx = headerIdxFor(headers, aliases);
    if (idx === -1) continue;
    updates.push({ range: `${colLetters(idx)}${rowNum}`, value: val });
  }

  if (updates.length === 0) return { success: false };
  await updateSheetCells(TAB_NAMES.targets, updates);
  return { success: true };
}

// One target's fields to write, located by stable URID (preferred) or derived key.
export interface TargetFieldUpdate {
  key?: string;
  urid?: string;
  fields: Record<string, string | undefined>;
}

// Batch-update many target rows in ONE sheet read + ONE cell-batch write. Rows are
// located by URID (preferred) then derived target key. With opts.fillOnly the write
// is non-destructive — a field is written only where the target's current cell is
// blank (used by Apollo bulk-research so enrichment never clobbers curated data);
// otherwise provided fields overwrite (used by bulk stage-set / field-set).
export async function bulkUpdateTargetFields(
  entries: TargetFieldUpdate[],
  opts: { fillOnly?: boolean } = {},
): Promise<{ updated: number }> {
  const valid = entries.filter(
    (e) => (e.urid?.trim() || e.key?.trim()) && e.fields && Object.keys(e.fields).length > 0,
  );
  if (valid.length === 0) return { updated: 0 };

  if (valid.some((e) => e.fields.phone !== undefined)) {
    await ensureColumn(TAB_NAMES.targets, "Phone");
  }

  const rows = await fetchSheetTab(TAB_NAMES.targets);
  if (rows.length < 2) return { updated: 0 };

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  const firstIdx = headers.indexOf("first name");
  const lastIdx = headers.indexOf("last name");
  const companyIdx = headers.indexOf("company");
  const emailIdx = headers.indexOf("email");

  // One pass to index every data row by URID and by derived key (first wins).
  const uridToRow = new Map<string, number>();
  const keyToRow = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    if (uridIdx !== -1) {
      const u = (rows[i][uridIdx] || "").trim().toLowerCase();
      if (u && !uridToRow.has(u)) uridToRow.set(u, i + 1);
    }
    const email = (emailIdx !== -1 ? rows[i][emailIdx] : "") || "";
    const name = [
      firstIdx !== -1 ? rows[i][firstIdx] || "" : "",
      lastIdx !== -1 ? rows[i][lastIdx] || "" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const company = (companyIdx !== -1 ? rows[i][companyIdx] : "") || "";
    const k = targetKeyOf({ email, name, company });
    if (k && !keyToRow.has(k)) keyToRow.set(k, i + 1);
  }

  const updates: { range: string; value: string }[] = [];
  const usedRows = new Set<number>();
  let updated = 0;

  for (const entry of valid) {
    const uridKey = (entry.urid || "").trim().toLowerCase();
    const key = (entry.key || "").trim().toLowerCase();
    let rowNum = -1;
    if (uridKey && uridToRow.has(uridKey)) rowNum = uridToRow.get(uridKey)!;
    else if (key && keyToRow.has(key)) rowNum = keyToRow.get(key)!;
    // Skip rows we can't find, and never write the same row twice in one batch.
    if (rowNum === -1 || usedRows.has(rowNum)) continue;
    usedRows.add(rowNum);

    const cell = (idx: number) => (rows[rowNum - 1][idx] || "").trim();
    let wrote = false;

    // Name → First/Last, respecting fill-only per sub-cell.
    if (entry.fields.name !== undefined) {
      const parts = entry.fields.name.trim().split(/\s+/).filter(Boolean);
      if (firstIdx !== -1 && !(opts.fillOnly && cell(firstIdx))) {
        updates.push({ range: `${colLetters(firstIdx)}${rowNum}`, value: parts[0] || "" });
        wrote = true;
      }
      if (lastIdx !== -1 && !(opts.fillOnly && cell(lastIdx))) {
        updates.push({ range: `${colLetters(lastIdx)}${rowNum}`, value: parts.slice(1).join(" ") });
        wrote = true;
      }
    }

    for (const [field, aliases] of Object.entries(TARGET_UPDATE_HEADERS)) {
      let val = entry.fields[field];
      if (val === undefined) continue;
      if (field === "linkedinUrl") val = normalizeLinkedinUrl(val);
      const idx = headerIdxFor(headers, aliases);
      if (idx === -1) continue;
      if (opts.fillOnly && cell(idx)) continue; // don't overwrite curated data
      updates.push({ range: `${colLetters(idx)}${rowNum}`, value: val });
      wrote = true;
    }

    if (wrote) updated++;
  }

  if (updates.length === 0) return { updated: 0 };
  await updateSheetCells(TAB_NAMES.targets, updates);
  return { updated };
}

// Physically delete rows from a tab by their 1-based sheet row numbers. Issues a
// single batchUpdate of deleteDimension requests, sorted DESCENDING so earlier
// deletions don't shift the indices of later ones. Best-effort: no-op if the tab's
// sheetId can't be resolved. Invalidates the cache so the next read is fresh.
export async function deleteSheetRows(tabName: string, rowNumbers: number[]): Promise<number> {
  if (tabName === TAB_NAMES.targets && (await unifiedProspects())) return deleteSheetRows(TAB_NAMES.contacts, await prospectContactRows(rowNumbers));
  if (tabName === TAB_NAMES.contacts || tabName === TAB_NAMES.targets) await assertBulkWrite();
  const rows = [...new Set(rowNumbers)].filter((n) => n >= 2).sort((a, b) => b - a);
  if (rows.length === 0) return 0;
  const sheetId = await getSheetId(tabName);
  if (sheetId == null) throw new Error(`Could not resolve sheetId for tab "${tabName}"`);
  const spreadsheetId = requireSpreadsheetId();
  const token = await getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`;
  const res = await sheetsFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: rows.map((n) => ({
        deleteDimension: {
          // rowNumber is 1-based; deleteDimension uses 0-based, end-exclusive.
          range: { sheetId, dimension: "ROWS", startIndex: n - 1, endIndex: n },
        },
      })),
    }),
  }, { mirrorTab: tabName });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Sheets deleteDimension error for "${tabName}" [${res.status}]: ${body}`);
  }
  cache.delete(tabName);
  return rows.length;
}

// Hard-delete contacts from the Contacts tab, matched by email (case-insensitive).
export async function bulkDeleteContacts(emails: string[]): Promise<{ deleted: number }> {
  const wanted = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) return { deleted: 0 };

  const rows = await fetchSheetTab(TAB_NAMES.contacts);
  if (rows.length < 2) return { deleted: 0 };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  if (emailIdx === -1) throw new Error("Contacts tab is missing the Email column");

  const rowNumbers: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const e = (rows[i][emailIdx] || "").trim().toLowerCase();
    // Prospecting-flagged rows share the tab; a Network delete never removes them.
    if (e && wanted.has(e) && !isProspectStatus(rows[i][headers.indexOf("relationship status")] || "")) rowNumbers.push(i + 1);
  }
  const statusIdx = headers.indexOf("relationship status");
  const nameIdx = headers.indexOf("name");
  const removedRows = rowNumbers.map((n) => rows[n - 1]);
  const deleted = await deleteSheetRows(TAB_NAMES.contacts, rowNumbers);
  if (deleted > 0) {
    await logNetworkMovements(removedRows.map((r) => ({
      email: r[emailIdx] || "", name: nameIdx !== -1 ? r[nameIdx] || "" : "",
      from: (statusIdx !== -1 ? r[statusIdx] : "") || "Cold", to: "Removed", reason: "Deleted",
    })));
  }
  return { deleted };
}

/** Append-only movement log (shares the Rating History tab). Never throws. */
export async function logNetworkMovements(
  items: { email: string; name?: string; from: string; to: string; reason: string }[],
): Promise<void> {
  if (!items.length) return;
  try {
    const ts = new Date().toISOString();
    await ensureTab(TAB_NAMES.ratingHistory, RATING_HISTORY_HEADERS);
    await appendSheetRows(TAB_NAMES.ratingHistory, items.map((m) => [ts, m.email, m.name || "", m.from, m.to, "", "manual", m.reason]));
  } catch (e) {
    console.error("logNetworkMovements failed", e);
  }
}

export const NETWORK_TARGETS_TAB = "Network Targets";

/** Read-only inputs for the Network Pyramid: movement log, per-tier targets, prospects. */
export async function buildNetworkPyramidData() {
  const [history, targetRows, prospects] = await Promise.all([
    fetchSheetTab(TAB_NAMES.ratingHistory).catch(() => [] as string[][]),
    fetchSheetTab(NETWORK_TARGETS_TAB).catch(() => [] as string[][]),
    buildTargets().catch(() => [] as Awaited<ReturnType<typeof buildTargets>>),
  ]);
  const h = (history[0] || []).map((x) => x.trim().toLowerCase());
  const at = (r: string[], k: string) => (h.indexOf(k) === -1 ? "" : r[h.indexOf(k)] || "").trim();
  const movements = history.slice(1).map((r) => ({ ts: at(r, "timestamp"), email: at(r, "email"), from: at(r, "previous"), to: at(r, "new") }))
    .filter((m) => m.ts && m.to && m.from !== m.to);
  const targets: Record<string, number> = {};
  for (const r of targetRows.slice(1)) {
    const n = Number((r[1] || "").replace(/[^0-9.]/g, ""));
    if (r[0] && Number.isFinite(n)) targets[r[0].trim()] = n;
  }
  return {
    movements,
    targets,
    prospects: prospects.map((p) => ({
      email: p.email || "", prime: p.prime || "", location: p.location || "",
      areas: [p.sector, p.title].filter(Boolean) as string[], dateAdded: p.dateAdded || "",
    })),
  };
}

export async function saveNetworkTargets(targets: Record<string, number>): Promise<void> {
  await ensureTab(NETWORK_TARGETS_TAB, ["Tier", "Target", "Updated"]);
  const ts = new Date().toISOString();
  const rows = Object.entries(targets).map(([tier, n]) => [tier, String(Math.max(0, Math.round(n))), ts]);
  await updateSheetCells(NETWORK_TARGETS_TAB, rows.flatMap((r, i) => r.map((value, j) => ({ range: `${"ABC"[j]}${i + 2}`, value }))));
}

// Hard-delete targets from the Targets tab. Each entry is matched by stable URID
// first (survives edits), falling back to the derived target key.
export async function bulkDeleteTargets(
  entries: { key?: string; urid?: string }[],
): Promise<{ deleted: number }> {
  const wantedUrids = new Set(
    entries.map((e) => (e.urid || "").trim().toLowerCase()).filter(Boolean),
  );
  const wantedKeys = new Set(
    entries.map((e) => (e.key || "").trim().toLowerCase()).filter(Boolean),
  );
  if (wantedUrids.size === 0 && wantedKeys.size === 0) return { deleted: 0 };

  const rows = await fetchSheetTab(TAB_NAMES.targets);
  if (rows.length < 2) return { deleted: 0 };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  const firstIdx = headers.indexOf("first name");
  const lastIdx = headers.indexOf("last name");
  const companyIdx = headers.indexOf("company");
  const emailIdx = headers.indexOf("email");

  const rowNumbers: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if (rowUrid && wantedUrids.has(rowUrid)) {
      rowNumbers.push(i + 1);
      continue;
    }
    if (wantedKeys.size > 0) {
      const email = (emailIdx !== -1 ? rows[i][emailIdx] : "") || "";
      const name = [
        firstIdx !== -1 ? rows[i][firstIdx] || "" : "",
        lastIdx !== -1 ? rows[i][lastIdx] || "" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const company = (companyIdx !== -1 ? rows[i][companyIdx] : "") || "";
      if (wantedKeys.has(targetKeyOf({ email, name, company }).toLowerCase())) {
        rowNumbers.push(i + 1);
      }
    }
  }
  const deleted = await deleteSheetRows(TAB_NAMES.targets, rowNumbers);
  return { deleted };
}

export interface PortfolioCompanyInput {
  name: string;
  website?: string;
  /** Maps to the "Focus Area(s)" column (drives the derived domain). */
  focusArea?: string;
  /** Maps to the "HQ" column. */
  location?: string;
  /** Maps to the "Summary" column. */
  description?: string;
  /** Company LinkedIn page — written to the "LinkedIn URL" column. */
  linkedinUrl?: string;
}

// Add a portfolio company as a new row in the Portfolio Companies tab. Stamps a
// stable URID (so it can later be edited/deleted by key), and writes fields
// header-aware so it works whatever column order the sheet actually uses.
export async function addPortfolioCompany(data: PortfolioCompanyInput): Promise<{ urid: string; syncError?: string }> {
  const name = data.name.trim();
  if (!name) throw new Error("Company name is required");

  // Reject duplicates up front: same name, website domain or a verified alias.
  // Read failures stop the add rather than risk a second record.
  const existing = await buildPortfolioCompanies(true);
  const nameKey = normalizePortcoName(name);
  const nameClash = existing.find((c) => nameKey && normalizePortcoName(c.name) === nameKey);
  const clash = nameClash
    ? { company: nameClash, reason: "same name" }
    : findCompanyClash(existing, { name, website: data.website });
  if (clash) {
    throw new Error(
      `${clash.company.name} is already in the portfolio (${clash.reason}) — open that company or add this domain to it instead.`,
    );
  }

  await ensureTab(TAB_NAMES.portfolio, PORTFOLIO_HEADERS);
  await ensureColumn(TAB_NAMES.portfolio, "URID");
  if (data.linkedinUrl?.trim()) await ensureColumn(TAB_NAMES.portfolio, "LinkedIn URL");

  const urid = crypto.randomUUID();
  // Keys are the lowercased sheet headers (see PORTFOLIO_COLS).
  const valueByHeader: Record<string, string> = {
    urid,
    "company name": name,
    website: (data.website || "").trim(),
    "focus area(s)": (data.focusArea || "").trim(),
    hq: (data.location || "").trim(),
    summary: (data.description || "").trim(),
    "linkedin url": (data.linkedinUrl || "").trim(),
  };

  const rows = await fetchSheetTab(TAB_NAMES.portfolio);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  if (headers.length === 0) {
    // Brand-new tab — write in PORTFOLIO_HEADERS order.
    await appendSheetRow(TAB_NAMES.portfolio, [
      urid,
      name,
      valueByHeader.website,
      valueByHeader["focus area(s)"],
      valueByHeader.hq,
      valueByHeader.summary,
    ]);
  } else {
    await appendSheetRow(
      TAB_NAMES.portfolio,
      headers.map((h) => valueByHeader[h] ?? ""),
    );
  }
  const { mirrorPortco } = await import("./portco-list.server");
  return { urid, ...await mirrorPortco({ ...data, urid }) };
}

// Overwrite sheet fields for an existing portfolio company (URID preferred, else
// exact name match via matchName). Unlike fillBlankPortfolioFields, this always
// writes the provided values — including clearing a cell when the value is "".
export async function updatePortfolioCompany(entry: {
  urid?: string;
  /** Name used to locate the row when URID is missing or not found. */
  matchName?: string;
  name: string;
  website?: string;
  focusArea?: string;
  location?: string;
  description?: string;
  /** Verified extra email domains; undefined leaves the cell untouched. */
  domainAliases?: string[];
  /** Dismissed suggestion domains; undefined leaves the cell untouched. */
  dismissedDomains?: string[];
  /** Company LinkedIn page; undefined leaves the cell untouched, "" clears it. */
  linkedinUrl?: string;
  /** Team-edited investment profile values (JSON cell); undefined leaves it untouched. */
  profileOverrides?: Record<string, string>;
  /** Create the sheet row when no matching row is found (Asana-only portcos). */
  upsertNew?: boolean;
}): Promise<{ updated: number; created?: boolean; urid?: string; syncError?: string; rejectedDomains?: { domain: string; reason: string }[] }> {
  const wantUrid = (entry.urid || "").trim().toLowerCase();
  const wantName = (entry.matchName || entry.name || "").trim().toLowerCase();
  const newName = (entry.name || "").trim();
  if (!newName) throw new Error("Company name is required");
  if (!wantUrid && !wantName) return { updated: 0 };

  await ensureTab(TAB_NAMES.portfolio, PORTFOLIO_HEADERS);
  await ensureColumn(TAB_NAMES.portfolio, "URID");

  // Aliases are checked against every other company so one domain never links two.
  let rejectedDomains: { domain: string; reason: string }[] | undefined;
  let aliasCell: string | undefined;
  if (entry.domainAliases) {
    const others = await buildPortfolioCompanies();
    const check = validateDomainAliases(
      entry.domainAliases,
      { name: entry.matchName || newName, website: entry.website },
      others.filter((o) => (wantUrid ? (o.urid || "").toLowerCase() !== wantUrid : true)),
    );
    rejectedDomains = check.rejected;
    aliasCell = check.accepted.join(", ");
    await ensureColumn(TAB_NAMES.portfolio, "Domain Aliases");
  }
  if (entry.dismissedDomains) await ensureColumn(TAB_NAMES.portfolio, "Dismissed Domains");
  if (entry.linkedinUrl !== undefined) await ensureColumn(TAB_NAMES.portfolio, "LinkedIn URL");
  if (entry.profileOverrides) await ensureColumn(TAB_NAMES.portfolio, "Profile Overrides");

  const rows = await fetchSheetTab(TAB_NAMES.portfolio, true);
  if (rows.length < 1) return { updated: 0 };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  const nameIdx = headers.indexOf("company name");

  let rowNumber = -1;
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if (wantUrid && rowUrid && rowUrid === wantUrid) {
      rowNumber = i + 1;
      break;
    }
  }
  // Name fallback only when we weren't asked to match a URID (or URID miss with
  // no urid on the request — same spirit as deletePortfolioCompany).
  if (rowNumber === -1 && !wantUrid && wantName && nameIdx !== -1) {
    for (let i = 1; i < rows.length; i++) {
      const rowName = (rows[i][nameIdx] || "").trim().toLowerCase();
      if (rowName && rowName === wantName) {
        rowNumber = i + 1;
        break;
      }
    }
  }
  // Stale URID: fall back to matchName so a rename/edit still lands.
  if (rowNumber === -1 && wantUrid && wantName && nameIdx !== -1) {
    for (let i = 1; i < rows.length; i++) {
      const rowName = (rows[i][nameIdx] || "").trim().toLowerCase();
      if (rowName && rowName === wantName) {
        rowNumber = i + 1;
        break;
      }
    }
  }
  const duplicate = rows.find((r, i) => i > 0 && i + 1 !== rowNumber && normalizePortcoName(r[nameIdx] || "") === normalizePortcoName(newName));
  if (duplicate) throw new Error(`${newName} already exists in the portfolio. Open that company instead.`);
  const valueByHeader: Record<string, string> = {
    "company name": newName,
    website: (entry.website || "").trim(),
    "focus area(s)": (entry.focusArea || "").trim(),
    hq: (entry.location || "").trim(),
    summary: (entry.description || "").trim(),
  };
  if (aliasCell !== undefined) valueByHeader["domain aliases"] = aliasCell;
  if (entry.linkedinUrl !== undefined) valueByHeader["linkedin url"] = normalizeLinkedinUrl(entry.linkedinUrl);
  if (entry.profileOverrides) valueByHeader["profile overrides"] = JSON.stringify(entry.profileOverrides);
  if (entry.dismissedDomains) valueByHeader["dismissed domains"] = parseDomainList(entry.dismissedDomains).join(", ");

  if (rowNumber === -1) {
    // Not in the sheet yet (e.g. an Asana-only portco): create the row instead
    // of failing, so the Edit button works for every portfolio company.
    if (!entry.upsertNew) return { updated: 0 };
    const urid = crypto.randomUUID();
    const appendMap: Record<string, string> = { urid, ...valueByHeader };
    await appendSheetRow(TAB_NAMES.portfolio, headers.map((h) => appendMap[h] ?? ""));
    const { mirrorPortco } = await import("./portco-list.server");
    return { updated: 1, created: true, urid, rejectedDomains, ...await mirrorPortco({ ...entry, urid }) };
  }

  const updates: { range: string; value: string }[] = [];
  for (const [header, value] of Object.entries(valueByHeader)) {
    const colIdx = headers.indexOf(header);
    if (colIdx === -1) continue;
    updates.push({ range: `${colLetters(colIdx)}${rowNumber}`, value });
  }
  if (updates.length === 0) return { updated: 0 };
  await updateSheetCells(TAB_NAMES.portfolio, updates);
  const { mirrorPortco } = await import("./portco-list.server");
  const urid = uridIdx >= 0 ? rows[rowNumber - 1][uridIdx] : entry.urid;
  return { updated: 1, rejectedDomains, ...await mirrorPortco({ ...entry, urid }) };
}

// Hard-delete a portfolio company from the Portfolio Companies tab. Matched by
// stable URID when given (survives edits); otherwise falls back to an exact
// (case-insensitive) company-name match. Name fallback is skipped when a URID was
// supplied but didn't match, so a stale URID can never nuke a same-named row.
export async function deletePortfolioCompany(entry: {
  urid?: string;
  name?: string;
}): Promise<{ deleted: number }> {
  const wantUrid = (entry.urid || "").trim().toLowerCase();
  const wantName = (entry.name || "").trim().toLowerCase();
  if (!wantUrid && !wantName) return { deleted: 0 };

  const rows = await fetchSheetTab(TAB_NAMES.portfolio);
  if (rows.length < 2) return { deleted: 0 };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  const nameIdx = headers.indexOf("company name");

  const rowNumbers: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if (wantUrid && rowUrid && rowUrid === wantUrid) {
      rowNumbers.push(i + 1);
      continue;
    }
    // Name fallback only for rows without a URID we were asked to match on.
    if (!wantUrid && wantName && nameIdx !== -1) {
      const rowName = (rows[i][nameIdx] || "").trim().toLowerCase();
      if (rowName && rowName === wantName) rowNumbers.push(i + 1);
    }
  }
  const deleted = await deleteSheetRows(TAB_NAMES.portfolio, rowNumbers);
  return { deleted };
}

// Hard-delete many portfolio companies in one sheet pass (URID preferred, name fallback
// only when that entry has no URID — same rules as deletePortfolioCompany).
export async function bulkDeletePortfolioCompanies(
  entries: { urid?: string; name?: string }[],
): Promise<{ deleted: number }> {
  const wantedUrids = new Set(
    entries.map((e) => (e.urid || "").trim().toLowerCase()).filter(Boolean),
  );
  // Name fallback only for entries that did not supply a URID.
  const wantedNames = new Set(
    entries
      .filter((e) => !(e.urid || "").trim())
      .map((e) => (e.name || "").trim().toLowerCase())
      .filter(Boolean),
  );
  if (wantedUrids.size === 0 && wantedNames.size === 0) return { deleted: 0 };

  const rows = await fetchSheetTab(TAB_NAMES.portfolio);
  if (rows.length < 2) return { deleted: 0 };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const uridIdx = headers.indexOf("urid");
  const nameIdx = headers.indexOf("company name");

  const rowNumbers: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const rowUrid = uridIdx !== -1 ? (rows[i][uridIdx] || "").trim().toLowerCase() : "";
    if (rowUrid && wantedUrids.has(rowUrid)) {
      rowNumbers.push(i + 1);
      continue;
    }
    if (wantedNames.size > 0 && nameIdx !== -1) {
      const rowName = (rows[i][nameIdx] || "").trim().toLowerCase();
      if (rowName && wantedNames.has(rowName)) rowNumbers.push(i + 1);
    }
  }
  const deleted = await deleteSheetRows(TAB_NAMES.portfolio, rowNumbers);
  return { deleted };
}

export async function appendTargetOutreach(
  targetKey: string,
  attempt: {
    date: string;
    method: string;
    summary: string;
    id: string;
    sourceGid?: string;
    portcos?: string[];
  },
  urid?: string,
): Promise<void> {
  await appendTargetOutreachRows([{ targetKey, urid, ...attempt }]);
}

/** Batch, header-aware append to the Target Outreach tab. */
export async function appendTargetOutreachRows(
  entries: Array<{
    targetKey: string;
    urid?: string;
    date: string;
    method: string;
    summary: string;
    id: string;
    sourceGid?: string;
    portcos?: string[];
  }>,
): Promise<void> {
  if (entries.length === 0) return;
  await ensureTab(TAB_NAMES.targetOutreach, TARGET_OUTREACH_HEADERS);
  await ensureColumn(TAB_NAMES.targetOutreach, "Target URID");
  await ensureColumn(TAB_NAMES.targetOutreach, "Source GID");
  await ensureColumn(TAB_NAMES.targetOutreach, "PortCos Mentioned");
  const rows = await fetchSheetTab(TAB_NAMES.targetOutreach);
  const headers = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const built = entries.map((e) => {
    const valueByHeader: Record<string, string> = {
      "target key": (e.targetKey || "").trim().toLowerCase(),
      date: e.date,
      method: e.method,
      summary: e.summary,
      id: e.id,
      "target urid": (e.urid || "").trim().toLowerCase(),
      "source gid": (e.sourceGid || "").trim(),
      "portcos mentioned": (e.portcos || [])
        .map((p) => p.trim())
        .filter(Boolean)
        .join(", "),
    };
    return headers.map((h) => valueByHeader[h] ?? "");
  });
  await appendSheetRows(TAB_NAMES.targetOutreach, built);
}

/** Activity GIDs already mirrored into the Target Outreach tab (sync dedupe). */
export async function fetchTargetOutreachGids(): Promise<Set<string>> {
  const rows = await fetchSheetTab(TAB_NAMES.targetOutreach).catch(() => [] as string[][]);
  const out = new Set<string>();
  if (rows.length < 2) return out;
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const gidIdx = headers.indexOf("source gid");
  if (gidIdx === -1) return out;
  for (let i = 1; i < rows.length; i++) {
    const gid = (rows[i][gidIdx] || "").trim();
    if (gid) out.add(gid);
  }
  return out;
}

// Save (append, last-wins) the latest AI connection plan for a target.
export async function saveTargetStrategy(
  targetKey: string,
  plan: ConnectionPlan,
  urid?: string,
): Promise<string> {
  await ensureTab(TAB_NAMES.targetStrategy, TARGET_STRATEGY_HEADERS);
  await ensureColumn(TAB_NAMES.targetStrategy, "Target URID");
  const updated = new Date().toISOString();
  // Row: ["Target Key", "Plan JSON", "Updated", "Target URID"].
  await appendSheetRow(TAB_NAMES.targetStrategy, [
    targetKey.trim().toLowerCase(),
    JSON.stringify(plan),
    updated,
    (urid || "").trim().toLowerCase(),
  ]);
  return updated;
}

export async function buildTargets(): Promise<TargetLead[]> {
  const [targetRows, outreachMap, strategyMap, eventRows] = await Promise.all([
    fetchTabWithUrids(TAB_NAMES.targets),
    buildTargetOutreachMap(),
    buildTargetStrategyMap(),
    fetchSheetTab(TAB_NAMES.events).catch(() => [] as string[][]),
  ]);
  const rawTargets = mapRows<Record<string, string>>(targetRows, TARGET_COLS);
  // Prospect event links share the CRM "Events" tab with Network (URID, then email).
  // Removed rows stay in the list so resolveProspectEvents can honour removals.
  const eventLinks = splitByParent(mapRows<Record<string, string>>(eventRows, EVENT_COLS));

  // Guarantee a unique client id per row even when the sheet has blank or
  // duplicated URIDs (legacy rows, manual copy-paste). repairTargetUrids fixes the
  // sheet itself; this keeps the UI correct until then — no colliding React keys
  // and no selection that spans two rows. urid is left as-is so writes still key
  // on the real value.
  const seenIds = new Set<string>();

  return rawTargets.map((t, idx) => {
    const firstName = t.firstName || "";
    const lastName = t.lastName || "";
    const name = [firstName, lastName].filter(Boolean).join(" ");
    // Outreach/strategy join on the stable urid first, then the legacy derived
    // key (email else name|company), so editing those fields can't detach them.
    const legacyKey = targetKeyOf({ email: t.email, name, company: t.company });
    const uridKey = (t.urid || "").trim().toLowerCase();
    const mergedKeys = splitIds(t.mergedUrids || "", /[,;\s]+/).map((u) => u.toLowerCase());
    const outreach = [
      ...(uridKey ? outreachMap[uridKey] || [] : []),
      ...mergedKeys.flatMap((m) => outreachMap[m] || []),
      ...(outreachMap[legacyKey] || []),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const connectionPlan = (uridKey ? strategyMap[uridKey] : undefined) || strategyMap[legacyKey];

    let id = (t.urid || "").trim() || `t-${idx}`;
    if (seenIds.has(id)) id = `${id}-${idx}`;
    seenIds.add(id);

    const linkRows: Record<string, string>[] = [];
    const seenLinks = new Set<Record<string, string>>();
    const addLinks = (rows: Record<string, string>[] = []) => {
      for (const r of rows) if (!seenLinks.has(r)) { seenLinks.add(r); linkRows.push(r); }
    };
    if (uridKey) addLinks(eventLinks.byUrid[uridKey]);
    for (const m of mergedKeys) addLinks(eventLinks.byUrid[m]);
    for (const e of (t.email || "").split(/[;,]/)) {
      const k = e.trim().toLowerCase();
      if (k) addLinks(eventLinks.byEmail[k]);
    }
    const linked = resolveProspectEvents(
      linkRows.map((r) => ({ eventName: r.eventName || "", type: r.type, removedAt: r.removedAt })),
      t.event,
    );

    return {
      id,
      urid: t.urid || undefined,
      name,
      title: t.role || "",
      company: t.company || "",
      linkedinUrl: t.linkedinUrl || "",
      email: t.email || "",
      phone: t.phone || "",
      location: t.location || "",
      // The Sector column is an industry list: canonicalize casing and reject
      // rows where a job title / headline landed in the Sector cell, so the
      // Sector filter only ever offers real sectors.
      sector: normalizeSector(t.sector),
      stage: (t.stage || "Prospecting") as PipelineStage,
      // Constrain the free-text "Source" column to the canonical enum on read
      // (legacy values like "Customer Discovery — Acme" → "Customer Discovery").
      originSource: normalizeSource(t.originSource),
      reasonSurfaced: t.reasonSurfaced || "",
      contactType: t.contactType || "",
      campaign: (t.campaign || "").trim(),
      event: (t.event || "").trim(),
      eventsAttended: linked.eventsAttended,
      eventsInvited: linked.eventsInvited,
      portcoTags: (t.portcoTags || "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
      dateAdded: t.dateAdded || "",
      followUp: (t.followUpFlag || "").trim().toLowerCase() === "true",
      followUpDue: (t.followUpDue || "").trim(),
      prime: canonicalOwnerName(t.prime),
      outreach,
      notes: t.researchPurpose || "",
      connectionPlan,
    };
  });
}

// Distinct non-blank values already present in the Targets "Campaign" column.
// The Campaign column IS the vocabulary — no separate catalog tab to keep in
// sync. Returns names sorted A→Z, deduped case-insensitively (first spelling wins).
export async function buildTargetCampaigns(): Promise<string[]> {
  const rows = await fetchSheetTab(TAB_NAMES.targets).catch(() => [] as string[][]);
  if (rows.length < 2) return [];
  const headers = (rows[0] || []).map((h) => (h || "").trim().toLowerCase());
  const idx = headers.indexOf("campaign");
  if (idx === -1) return [];
  const byKey = new Map<string, string>();
  for (let i = 1; i < rows.length; i++) {
    const value = (rows[i][idx] || "").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, value);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}


/**
 * Fill blank Portfolio Companies cells for a named company. Never overwrites
 * existing sheet values. Keys map to sheet columns: website, hq (location),
 * summary (description), focus area(s) (domain).
 * Returns the sheet column labels that were written.
 */
export async function fillBlankPortfolioFields(
  companyName: string,
  fields: {
    website?: string;
    location?: string;
    description?: string;
    domain?: string;
  },
): Promise<string[]> {
  const target = companyName.trim().toLowerCase();
  if (!target) return [];

  const rows = await fetchSheetTab(TAB_NAMES.portfolio).catch(() => [] as string[][]);
  if (rows.length < 2) return [];
  const headers = (rows[0] || []).map((h) => (h || "").trim().toLowerCase());
  const nameIdx = headers.findIndex((h) => h === "company name" || h === "name");
  if (nameIdx === -1) return [];

  const colFor: Record<string, string> = {
    website: "website",
    location: "hq",
    description: "summary",
    domain: "focus area(s)",
  };
  const proposed: Record<string, string> = {};
  if (fields.website?.trim()) proposed.website = fields.website.trim();
  if (fields.location?.trim()) proposed.location = fields.location.trim();
  if (fields.description?.trim()) proposed.description = fields.description.trim();
  if (fields.domain?.trim()) proposed.domain = fields.domain.trim();

  let rowNumber = -1; // 1-based sheet row
  for (let i = 1; i < rows.length; i++) {
    if ((rows[i][nameIdx] || "").trim().toLowerCase() === target) {
      rowNumber = i + 1;
      break;
    }
  }
  if (rowNumber === -1) return []; // Asana-only portcos have no sheet row

  const updates: { range: string; value: string }[] = [];
  const written: string[] = [];
  for (const [key, value] of Object.entries(proposed)) {
    const headerName = colFor[key];
    const colIdx = headers.indexOf(headerName);
    if (colIdx === -1) continue;
    const existing = (rows[rowNumber - 1][colIdx] || "").trim();
    if (existing) continue;
    updates.push({ range: `${colLetters(colIdx)}${rowNumber}`, value });
    written.push(headerName);
  }
  if (updates.length > 0) await updateSheetCells(TAB_NAMES.portfolio, updates);
  return written;
}

function parseProfileOverrides(cell: string | undefined): Record<string, string> | undefined {
  if (!cell?.trim()) return undefined;
  try {
    const v = JSON.parse(cell);
    if (!v || typeof v !== "object") return undefined;
    return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string")) as Record<string, string>;
  } catch {
    return undefined;
  }
}

export async function buildPortfolioCompanies(fresh = false): Promise<PortfolioCompany[]> {
  const companyRows = await fetchSheetTab(TAB_NAMES.portfolio, fresh);
  const rawCompanies = mapRows<Record<string, string>>(companyRows, PORTFOLIO_COLS);

  // Skip blank/junk rows (no name and nothing else usable) so they don't
  // become empty cards on the portfolio tab.
  const usableCompanies = rawCompanies.filter((c) => {
    if ((c.name || "").trim()) return true;
    return false;
  });

  return usableCompanies.map((c, idx) => {
    const name = (c.name || "").trim();

    // Parse Focus Area(s) as domain — map to closest PortfolioDomain
    const rawDomain = (c.domain || "").trim();
    const domainMap: Record<string, PortfolioDomain> = {
      security: "Security",
      ai: "AI",
      "artificial intelligence": "AI",
      data: "Data",
      cloud: "Cloud",
      infrastructure: "Cloud",
      logistics: "Supply Chain",
      "supply chain": "Supply Chain",
      silicon: "Silicon",
      "developer tools": "Cloud",
    };
    // Check each focus area keyword
    // Whole-word matching only: substring checks made "supply chain" match "ai".
    const domainLower = rawDomain.toLowerCase();
    let domain: PortfolioDomain = "Cloud";
    const exact = domainLower.split(/[,;/|]/).map((t) => t.trim()).find((t) => domainMap[t]);
    if (exact) {
      domain = domainMap[exact]!;
    } else {
      const keywords = Object.keys(domainMap).sort((a, b) => b.length - a.length);
      const hit = keywords.find((k) => new RegExp(`\\b${k}\\b`).test(domainLower));
      if (hit) domain = domainMap[hit]!;
    }

    return {
      id: c.urid || `pc-${idx}`,
      urid: c.urid || undefined,
      name,
      sector: rawDomain,
      domain,
      website: c.website || "",
      domainAliases: parseDomainList(c.domainAliases),
      dismissedDomains: parseDomainList(c.dismissedDomains),
      profileOverrides: parseProfileOverrides(c.profileOverrides),
      linkedinUrl: "",
      location: c.location || "",
      description: c.description || "",
      contactName: "",
      contactEmail: "",
      contactPhone: "",
      employees: [],
      events: [],
      introductions: [],
    };
  });
}

// ── App-added events (stored in the Sheet, NEVER written to Asana) ──
// Returns the same AsanaEvent shape so they merge seamlessly with the
// Asana-sourced events on the Events page. gids are prefixed "app-" so the
// UI can mark them as locally added.
const APP_EVENT_COLS: Record<string, string> = {
  name: "name",
  date: "date",
  status: "status",
  type: "type",
  lead: "lead",
  format: "format",
  role: "role",
  sectors: "sectors",
  portcos: "portcos",
};

function splitList(v: string): string[] {
  return (v || "")
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** First usable address from a multi-email Contacts cell (lowercased). */
export function primarySheetEmail(email: string): string {
  return (email || "").split(/[;,]/)[0]?.trim().toLowerCase() || "";
}

/** Strip Gmail calendar prefix noise from an invitation subject. */
export function cleanCalendarEventName(subject: string): string {
  const cleaned = (subject || "")
    .replace(/^(updated\s+)?invitation:\s*/i, "")
    .replace(/^accepted:\s*/i, "")
    .replace(/^tentative:\s*/i, "")
    .replace(/^declined:\s*/i, "")
    .replace(/^canceled?\s+event:\s*/i, "")
    .replace(/^cancelled\s+event:\s*/i, "")
    .trim();
  return cleaned || (subject || "").trim();
}

const EVENT_ATTENDANCE_HEADERS = ["Contact Email", "Event Name", "Date", "Type"];
const CATALOG_EVENT_TYPES = new Set(["conference", "dinner", "webinar", "meeting"]);

export interface EventAttendanceInput {
  email: string;
  eventName: string;
  date?: string;
  type?: "attended" | "invited";
  urid?: string;
  /** Allow a URID-only link when the person has no email (Prospecting profiles). */
  allowUridOnly?: boolean;
  /** Also ensure an App Events catalog row (default true). */
  ensureCatalog?: boolean;
  catalogType?: string;
}

export interface EventAttendanceWriteResult {
  attendanceWritten: number;
  catalogWritten: number;
  skipped: number;
}

/**
 * Idempotent Events-tab attendance (+ optional App Events catalog) writes.
 * Dedupes on lowercased `email|eventName`. Used by Gmail calendar sync, email
 * send close-the-loop, Notes backfill, and manual addEvent.
 */
export async function ensureEventAttendanceBatch(
  items: EventAttendanceInput[],
  /** onPending receives the links that pass the duplicate checks; dryRun stops before any write. */
  opts: { dryRun?: boolean; onPending?: (rows: Array<{ email: string; eventName: string; type: string }>) => void } = {},
): Promise<EventAttendanceWriteResult> {
  if (items.length === 0) {
    return { attendanceWritten: 0, catalogWritten: 0, skipped: 0 };
  }

  const today = new Date().toISOString().slice(0, 10);
  const isIso = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

  await ensureTab(TAB_NAMES.events, EVENT_ATTENDANCE_HEADERS);
  if (items.some((i) => i.urid)) await ensureColumn(TAB_NAMES.events, "Contact URID");

  const existingAttendance = new Set<string>();
  // Pairs that already have an Attended link: an Attended write upgrades an Invited-only pair.
  const existingAttended = new Set<string>();
  // Fresh read: Worker instances hold stale caches, and sequential adds must see
  // each other's rows to avoid duplicate links.
  const evRows = await fetchSheetTab(TAB_NAMES.events, true).catch(() => [] as string[][]);
  if (evRows.length > 1) {
    const hdr = evRows[0].map((h) => (h || "").trim().toLowerCase());
    const emailIdx = hdr.indexOf("contact email") >= 0 ? hdr.indexOf("contact email") : 0;
    const nameIdx = hdr.indexOf("event name") >= 0 ? hdr.indexOf("event name") : 1;
    const uridIdx = hdr.indexOf("contact urid");
    const removedIdx = hdr.indexOf("removed at");
    const typeIdx = hdr.indexOf("type");
    for (const r of evRows.slice(1)) {
      // Unlinked rows don't block re-adding the same event later.
      if (removedIdx >= 0 && (r[removedIdx] || "").trim()) continue;
      const em = (r[emailIdx] || "").trim().toLowerCase();
      const nm = (r[nameIdx] || "").trim().toLowerCase();
      const cu = uridIdx >= 0 ? (r[uridIdx] || "").trim().toLowerCase() : "";
      const attended = typeIdx < 0 || (r[typeIdx] || "attended").trim().toLowerCase() !== "invited";
      if (em && nm) existingAttendance.add(`${em}|${nm}`);
      if (cu && nm) existingAttendance.add(`urid:${cu}|${nm}`);
      if (attended && em && nm) existingAttended.add(`${em}|${nm}`);
      if (attended && cu && nm) existingAttended.add(`urid:${cu}|${nm}`);
    }
  }

  const existingCatalog = new Set(
    (await buildAppEvents().catch(() => [] as AsanaEvent[])).map((e) =>
      e.name.trim().toLowerCase(),
    ),
  );

  const attendancePending: {
    email: string;
    eventName: string;
    date: string;
    type: string;
    urid?: string;
  }[] = [];
  const catalogRows: string[][] = [];
  let skipped = 0;

  for (const item of items) {
    const email = primarySheetEmail(item.email || "");
    const eventName = (item.eventName || "").trim();
    const uridOnly = !email.includes("@") && !!item.allowUridOnly && !!(item.urid || "").trim();
    if ((!email.includes("@") && !uridOnly) || !eventName) {
      skipped++;
      continue;
    }
    // 1:1 syncs / briefings / DTC working meetings stay on Activity — not Events.
    if (!shouldCatalogAsCrmEvent(eventName)) {
      skipped++;
      continue;
    }
    const nameKey = eventName.toLowerCase();
    const uridKey = (item.urid || "").trim().toLowerCase();
    const pairKey = uridOnly ? `urid:${uridKey}|${nameKey}` : `${email.toLowerCase()}|${nameKey}`;
    const uridPairKey = uridKey ? `urid:${uridKey}|${nameKey}` : "";
    const date = isIso(item.date) ? item.date! : today;
    const linkType: "attended" | "invited" =
      item.type || (isIso(item.date) && item.date! > today ? "invited" : "attended");

    if (item.ensureCatalog !== false && !existingCatalog.has(nameKey)) {
      const typeRaw = (item.catalogType || "meeting").toLowerCase();
      const catalogType = CATALOG_EVENT_TYPES.has(typeRaw) ? typeRaw : "meeting";
      // APP_EVENT_HEADERS: Name, Date, Status, Type, Lead, Format, Role, Sectors, PortCos
      catalogRows.push([eventName, date, "", catalogType, "", "", "", "", ""]);
      existingCatalog.add(nameKey);
    }

    const seen = linkType === "attended" ? existingAttended : existingAttendance;
    if (seen.has(pairKey) || (uridPairKey && seen.has(uridPairKey))) {
      skipped++;
      continue;
    }
    existingAttendance.add(pairKey);
    if (uridPairKey) existingAttendance.add(uridPairKey);
    if (linkType === "attended") {
      existingAttended.add(pairKey);
      if (uridPairKey) existingAttended.add(uridPairKey);
    }
    attendancePending.push({
      email,
      eventName,
      date,
      type: linkType,
      urid: item.urid,
    });
  }

  opts.onPending?.(attendancePending);
  if (opts.dryRun) return { attendanceWritten: 0, catalogWritten: 0, skipped };

  if (catalogRows.length) {
    await ensureTab(TAB_NAMES.appEvents, APP_EVENT_HEADERS);
    await appendSheetRows(TAB_NAMES.appEvents, catalogRows);
  }

  if (attendancePending.length) {
    const sheetRows = await fetchSheetTab(TAB_NAMES.events).catch(() => [] as string[][]);
    const headers = (sheetRows[0] || []).map((h) => h.trim().toLowerCase());
    const values = attendancePending.map((r) => {
      const byHeader: Record<string, string> = {
        "contact urid": r.urid ?? "",
        "contact email": r.email,
        "event name": r.eventName,
        date: r.date,
        type: r.type,
      };
      return headers.length
        ? headers.map((h) => byHeader[h] ?? "")
        : [r.email, r.eventName, r.date, r.type];
    });
    await appendSheetRows(TAB_NAMES.events, values);
  }

  return {
    attendanceWritten: attendancePending.length,
    catalogWritten: catalogRows.length,
    skipped,
  };
}

/**
 * Unlink one event from one person (append-only). Stamps "Removed At" on every
 * active matching row (by Contact URID, else email; same event name and type).
 * When no row exists — the link came only from the legacy Targets "Event" cell —
 * a stamped row is appended instead, so the cell itself is never cleared.
 * The event itself (Events DB / App Events) is never touched.
 */
export async function unlinkEventAttendance(input: {
  urid?: string;
  email?: string;
  eventName: string;
  type: "attended" | "invited";
}): Promise<{ stamped: number; appended: number }> {
  const eventName = (input.eventName || "").trim();
  const urid = (input.urid || "").trim();
  const emails = (input.email || "").split(/[;,]/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!eventName || (!urid && !emails.length)) throw new Error("Missing person or event");

  await ensureTab(TAB_NAMES.events, EVENT_ATTENDANCE_HEADERS);
  if (urid) await ensureColumn(TAB_NAMES.events, "Contact URID");
  const removedCol = await ensureColumn(TAB_NAMES.events, "Removed At");
  const rows = await fetchSheetTab(TAB_NAMES.events, true);
  const hdr = (rows[0] || []).map((h) => (h || "").trim().toLowerCase());
  const col = (h: string) => hdr.indexOf(h);
  const [uridIdx, emailIdx, nameIdx, typeIdx] = [col("contact urid"), col("contact email"), col("event name"), col("type")];
  const today = new Date().toISOString().slice(0, 10);
  const nameKey = eventName.toLowerCase();
  const updates: { range: string; value: string }[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if ((r[removedCol] || "").trim()) continue;
    if ((r[nameIdx] || "").trim().toLowerCase() !== nameKey) continue;
    if (((r[typeIdx] || "attended").trim().toLowerCase() === "invited" ? "invited" : "attended") !== input.type) continue;
    const rowUrid = uridIdx >= 0 ? (r[uridIdx] || "").trim().toLowerCase() : "";
    const rowEmail = (r[emailIdx] || "").trim().toLowerCase();
    const mine = (urid && rowUrid === urid.toLowerCase()) || (!rowUrid && rowEmail && emails.includes(rowEmail));
    if (mine) updates.push({ range: `${colLetters(removedCol)}${i + 1}`, value: today });
  }
  if (updates.length) {
    await updateSheetCells(TAB_NAMES.events, updates);
    return { stamped: updates.length, appended: 0 };
  }
  const byHeader: Record<string, string> = {
    "contact urid": urid,
    "contact email": emails[0] || "",
    "event name": eventName,
    date: today,
    type: input.type,
    "removed at": today,
  };
  await appendSheetRows(TAB_NAMES.events, [hdr.map((h) => byHeader[h] ?? "")]);
  return { stamped: 0, appended: 1 };
}

/**
 * Backfill Events attendance from Notes already shaped as calendar meetings or
 * `[Event: …]` email tags. Idempotent via email|event dedupe.
 */
export async function shipNotesToEventAttendance(): Promise<EventAttendanceWriteResult> {
  const rows = await fetchSheetTab(TAB_NAMES.interactions).catch(() => [] as string[][]);
  if (rows.length < 2) return { attendanceWritten: 0, catalogWritten: 0, skipped: 0 };

  const hdr = rows[0].map((h) => (h || "").trim().toLowerCase());
  const emailIdx = hdr.indexOf("contact email");
  const dateIdx = hdr.indexOf("timestamp");
  const summaryIdx = hdr.indexOf("note content");
  const typeIdx = hdr.indexOf("type");
  const uridIdx = hdr.indexOf("contact urid");
  if (emailIdx < 0 || summaryIdx < 0) {
    return { attendanceWritten: 0, catalogWritten: 0, skipped: 0 };
  }

  const items: EventAttendanceInput[] = [];
  const seen = new Set<string>();

  for (const row of rows.slice(1)) {
    const email = primarySheetEmail(row[emailIdx] || "");
    const summary = (row[summaryIdx] || "").trim();
    const type = (typeIdx >= 0 ? row[typeIdx] || "" : "").trim().toLowerCase();
    const date = dateIdx >= 0 ? (row[dateIdx] || "").trim() : "";
    const urid = uridIdx >= 0 ? (row[uridIdx] || "").trim() : "";
    if (!email || !summary) continue;

    let eventName = "";
    let linkType: "attended" | "invited" | undefined;

    const eventTag = summary.match(/\[Event:\s*([^\]]+)\]/i);
    if (eventTag) {
      eventName = eventTag[1].trim();
      linkType = "invited";
    } else if (type === "meeting" || type === "event") {
      const meetingPrefix = summary.match(/^Meeting:\s*(.+)$/i);
      if (meetingPrefix) {
        eventName = cleanCalendarEventName(meetingPrefix[1]);
      } else if (type === "event" && summary.length <= 120 && !summary.includes("·")) {
        // Short, clean "event" notes (manual / picker) — use the summary as name.
        eventName = summary.trim();
      }
    }

    if (!eventName) continue;
    const key = `${email.toLowerCase()}|${eventName.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      email,
      eventName,
      date: date || undefined,
      type: linkType,
      urid: urid || undefined,
      ensureCatalog: true,
      catalogType: "meeting",
    });
  }

  return ensureEventAttendanceBatch(items);
}

export async function buildAppEvents(): Promise<AsanaEvent[]> {
  let rows: string[][] = [];
  try {
    rows = await fetchSheetTab(TAB_NAMES.appEvents);
  } catch {
    return []; // Tab doesn't exist yet — no app events.
  }
  const raw = mapRows<Record<string, string>>(rows, APP_EVENT_COLS);
  const today = new Date().toISOString().split("T")[0];

  return raw
    .filter((e) => {
      const name = (e.name || "").trim();
      // Hide legacy App Events rows that were auto-imported 1:1 meetings.
      return name && shouldCatalogAsCrmEvent(name);
    })
    .map((e, idx) => {
      const date = (e.date || "").trim();
      const status: AsanaEvent["status"] =
        (e.status || "").trim().toLowerCase() === "completed"
          ? "completed"
          : (e.status || "").trim().toLowerCase() === "planned"
            ? "planned"
            : date && date < today
              ? "completed"
              : "planned";
      const typeRaw = (e.type || "").trim().toLowerCase();
      const type = (
        ["conference", "dinner", "webinar", "meeting"].includes(typeRaw) ? typeRaw : "meeting"
      ) as AsanaEvent["type"];
      const fmtRaw = (e.format || "").trim().toLowerCase();
      const format = (["in-person", "virtual", "hybrid"].includes(fmtRaw) ? fmtRaw : undefined) as
        | EventFormat
        | undefined;
      const roleRaw = (e.role || "").trim().toLowerCase();
      const role = roleRaw === "hosted" || roleRaw === "sponsored" ? roleRaw : undefined;

      return {
        gid: `app-${idx}`,
        name: (e.name || "").trim(),
        date,
        status,
        portcos: splitList(e.portcos),
        role,
        type,
        lead: (e.lead || "").trim() || undefined,
        format,
        sectors: splitList(e.sectors),
      };
    });
}

// ── Utility ──────────────────────────────────────────────────

// Buckets of child rows keyed by parent identity: by stable urid when the child
// carries one, else by (lowercased) email. A row appears in exactly one bucket.
interface ParentBuckets {
  byUrid: Record<string, Record<string, string>[]>;
  byEmail: Record<string, Record<string, string>[]>;
}

function splitByParent(items: Record<string, string>[]): ParentBuckets {
  const byUrid: Record<string, Record<string, string>[]> = {};
  const byEmail: Record<string, Record<string, string>[]> = {};
  for (const it of items) {
    const cu = (it.curid || "").trim().toLowerCase();
    // Index by URID when present — AND still by email so multi-email contacts
    // (and urid mismatches) can still find Notes/Events/Intros rows.
    if (cu) (byUrid[cu] ||= []).push(it);
    const e = (it.email || "").trim().toLowerCase();
    if (e) (byEmail[e] ||= []).push(it);
  }
  return { byUrid, byEmail };
}

function groupBy(
  items: Record<string, string>[],
  key: string,
): Record<string, Record<string, string>[]> {
  const map: Record<string, Record<string, string>[]> = {};
  for (const item of items) {
    const k = (item[key] || "").toLowerCase();
    if (!k) continue;
    if (!map[k]) map[k] = [];
    map[k].push(item);
  }
  return map;
}

// ── PortCo Event Exposure ────────────────────────────────────

export const PORTCO_EXPOSURE_HEADERS = [
  "Company",
  "Event",
  "Date",
  "Format",
  "Source",
  "Logged Date",
];

/** Read the PortCo Event Exposure tab and group rows by company name. */
export async function buildPortcoExposures(): Promise<Map<string, PortCoExposure[]>> {
  await ensureTab(TAB_NAMES.portcoExposure, PORTCO_EXPOSURE_HEADERS);
  const rows = await fetchSheetTab(TAB_NAMES.portcoExposure).catch(() => [] as string[][]);
  if (rows.length < 2) return new Map();

  const map = new Map<string, PortCoExposure[]>();
  const header = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name.toLowerCase());
  const companyIdx = idx("Company");
  const eventIdx = idx("Event");
  const dateIdx = idx("Date");
  const formatIdx = idx("Format");
  const sourceIdx = idx("Source");
  const loggedDateIdx = idx("Logged Date");

  for (const r of rows.slice(1)) {
    const company = companyIdx === -1 ? "" : r[companyIdx] || "";
    if (!company.trim()) continue;
    const exp: PortCoExposure = {
      company: company.trim(),
      event: eventIdx === -1 ? "" : r[eventIdx] || "",
      date: dateIdx === -1 ? "" : r[dateIdx] || "",
      format: formatIdx === -1 ? "" : r[formatIdx] || "",
      source: sourceIdx === -1 ? "" : r[sourceIdx] || "",
      loggedDate: loggedDateIdx === -1 ? "" : r[loggedDateIdx] || "",
    };
    const key = company.trim().toLowerCase();
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(exp);
  }

  return map;
}

/** Raw contact event tags ("Events" tab) joined to contact names, for attendee reconciliation. */
export async function readContactEventTags(): Promise<Array<{ email: string; name: string; eventName: string; date: string; kind: string; added: string }>> {
  // Network and Prospecting people share the CRM "Events" tab; resolve both so
  // prospects' attendance can join the event lists too (kind tells them apart).
  const [contacts, targets] = await Promise.all([buildContacts(), buildTargets().catch(() => [] as TargetLead[])]);
  type Person = { email: string; name: string; added: string; kind: string };
  const byUrid = new Map<string, Person>();
  const byEmail = new Map<string, Person>();
  const index = (urid: string | undefined, email: string, p: Person) => {
    if (urid) byUrid.set(String(urid).toLowerCase(), p);
    for (const e of (email || "").split(/[;,]/)) if (e.trim() && !byEmail.has(e.trim().toLowerCase())) byEmail.set(e.trim().toLowerCase(), p);
  };
  for (const c of contacts) index(c.urid, c.email, { email: c.email, name: c.name, added: String((c as { dateAdded?: string }).dateAdded || ""), kind: "Network" });
  for (const t of targets) index(t.urid, t.email, { email: t.email, name: t.name, added: t.dateAdded || "", kind: "Prospect" });
  const rows = mapRows<Record<string, string>>(await fetchSheetTab(TAB_NAMES.events, true).catch(() => [] as string[][]), EVENT_COLS);
  return rows
    .filter((r) => !r.removedAt && (r.type || "attended").toLowerCase() === "attended" && (r.eventName || "").trim())
    .map((r) => {
      const c = byUrid.get((r.curid || "").toLowerCase()) || byEmail.get((r.email || "").toLowerCase());
      const email = (c?.email || r.email || "").split(/[;,]/)[0].trim();
      return { email, name: c?.name || email, eventName: r.eventName.trim(), date: r.date || "", kind: c?.kind || "Network", added: c?.added || "" };
    })
    .filter((t) => t.email || t.name);
}

/** Live (not removed) person-event tag rows naming any of `names` (case/punctuation-insensitive). */
export async function readEventTagRows(names: string[]): Promise<Array<{ email: string; curid: string; eventName: string; type: string }>> {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const wanted = new Set(names.map(norm).filter(Boolean));
  if (!wanted.size) return [];
  const rows = mapRows<Record<string, string>>(await fetchSheetTab(TAB_NAMES.events).catch(() => [] as string[][]), EVENT_COLS);
  return rows
    .filter((r) => !r.removedAt && wanted.has(norm(r.eventName || "")))
    .map((r) => ({ email: (r.email || "").trim(), curid: (r.curid || "").trim(), eventName: (r.eventName || "").trim(), type: (r.type || "attended").toLowerCase() }));
}
