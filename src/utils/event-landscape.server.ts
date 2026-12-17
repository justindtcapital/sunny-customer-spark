import {
  buildEventLandscapePayload,
  buildLumaCreateBody,
  chunkIds,
  isEmailAllowedForNetworkCheck,
  normalizeEmailList,
  sanitizePortcoSuggestions,
  type LandscapeCategoryDraft,
  type LandscapePortcoOption,
  type LandscapePortcoSuggestion,
  type LandscapePurposeDraft,
  type LandscapeSource,
  type LandscapeStatusEntry,
  type LumaEventInput,
} from "@/lib/event-landscape";
import { eventPeople } from "@/lib/event-people";
import { eventReferenceNames } from "@/lib/event-cleanup";
import { callGeminiJSON } from "./gemini.server";
import { loadLandscapesFeed } from "./landscapes-sync.server";
import {
  buildContacts,
  buildPortfolioCompanies,
  buildTargets,
  logOpsEvent,
  readEventTagRows,
} from "./sheets.server";
import { readAttendees, readPlannerEvents, updatePlannerEvent } from "./event-planner.server";
import { listCampaigns, listMembers, saveCampaign } from "./campaigns.server";

const DEFAULT_EVENT_LANDSCAPE_URL = "https://landscapes.dt-capital.net/api/public/event-landscape";
const LUMA_CREATE_URL = "https://public-api.luma.com/v1/event/create";
const LUMA_GET_URL = "https://public-api.luma.com/v1/events/get";

function eventLandscapeEndpoint(): string {
  const explicit = (process.env["LANDSCAPES_EVENT_URL"] ?? "").trim();
  if (/^https?:\/\//i.test(explicit)) return explicit;
  const webhook = (process.env["LANDSCAPES_WEBHOOK_URL"] ?? "").trim();
  if (/^https?:\/\//i.test(webhook)) {
    try {
      return `${new URL(webhook).origin}/api/public/event-landscape`;
    } catch {
      // fall through
    }
  }
  return DEFAULT_EVENT_LANDSCAPE_URL;
}

function landscapesSecret(): string {
  return (process.env["LANDSCAPES_SYNC_SECRET"] ?? "").trim();
}

export function isLumaConfigured(): boolean {
  return (process.env["LUMA_API_KEY"] ?? "").trim().length > 0;
}

/** Query DTC Landscapes for existing event or campaign landscapes (chunks of max 200 IDs). */
export async function fetchEventLandscapes(
  source: LandscapeSource,
  ids: string[],
): Promise<{ landscapes: Record<string, LandscapeStatusEntry>; error?: string }> {
  const secret = landscapesSecret();
  const chunks = chunkIds(ids, 200);
  if (!secret || chunks.length === 0) return { landscapes: {} };

  const endpoint = eventLandscapeEndpoint();
  const map: Record<string, LandscapeStatusEntry> = {};
  let firstError: string | undefined;

  await Promise.all(
    chunks.map(async (chunk) => {
      const url = `${endpoint}?source=${encodeURIComponent(source)}&ids=${encodeURIComponent(chunk.join(","))}`;
      try {
        const res = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${secret}`,
            Accept: "application/json",
          },
          redirect: "manual",
          signal: AbortSignal.timeout(15_000),
        });
        if (res.status >= 300 && res.status < 400) {
          firstError ||= `Landscapes lookup redirected (${res.status}).`;
          return;
        }
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          firstError ||= `Landscapes lookup returned HTTP ${res.status}${txt ? `: ${txt.slice(0, 120)}` : ""}`;
          return;
        }
        const body = (await res.json()) as { landscapes?: LandscapeStatusEntry[] };
        for (const item of body.landscapes ?? []) {
          if (item?.id && item?.url) map[item.id] = item;
        }
      } catch (err) {
        firstError ||= err instanceof Error ? err.message : String(err);
      }
    }),
  );

  const out: { landscapes: Record<string, LandscapeStatusEntry>; error?: string } = { landscapes: map };
  if (firstError) out.error = firstError;
  return out;
}

async function resolvePortcoDetails(namesOrUrids: string[]): Promise<
  Array<{ input: string; name: string; urid: string; domain: string; sector: string; summary: string }>
> {
  const clean = [...new Set(namesOrUrids.map((x) => x.trim()).filter(Boolean))];
  if (!clean.length) return [];
  const companies = await buildPortfolioCompanies().catch(() => []);
  const byName = new Map(companies.map((c) => [c.name.trim().toLowerCase(), c]));
  const byUrid = new Map(
    companies
      .filter((c) => c.urid)
      .map((c) => [(c.urid || "").trim().toLowerCase(), c]),
  );
  return clean.map((raw) => {
    const key = raw.toLowerCase();
    const match = byUrid.get(key) ?? byName.get(key);
    return {
      input: raw,
      name: match?.name || raw,
      urid: match?.urid || match?.id || raw,
      domain: match?.domain || "",
      sector: match?.sector || "",
      summary: (match?.description || match?.tagline || "").slice(0, 260),
    };
  });
}

/** Load active (non-exited) portfolio companies with approved summaries for wizard selection & V.I.C. matching. */
async function loadActivePortcoCatalog(): Promise<LandscapePortcoOption[]> {
  try {
    const { rows } = await loadLandscapesFeed(false, { signals: false });
    return rows
      .filter((r) => r.is_active)
      .map((r) => ({
        name: r.name,
        urid: r.crm_urid,
        domain: r.domain || "",
        sector: r.focus_area || "",
        summary: (r.description || r.summary || "").slice(0, 240),
      }));
  } catch {
    const companies = await buildPortfolioCompanies().catch(() => []);
    return companies
      .map((c) => ({
        name: c.name.trim(),
        urid: c.urid || c.id || c.name.trim(),
        domain: c.domain || "",
        sector: c.sector || "",
        summary: (c.description || c.tagline || "").slice(0, 240),
      }))
      .filter((c) => Boolean(c.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }
}

const PURPOSE_SYSTEM = `You are V.I.C., the AI assistant for Dell Technologies Capital (DTC).
Draft a crisp, executive-ready event or campaign brief for a customer-facing DTC Landscape page.
Never invent dates, venues, companies, or metrics that are not in the provided record.
Return strict JSON:
{
  "purpose": "1-2 concise sentences explaining what this gathering/campaign is about and why it matters.",
  "approach": "1-2 sentences describing the format/structure and how attendees will engage.",
  "intention": "1 clear sentence stating the main goal / desired outcome."
}`;

/** Use V.I.C. (Gemini) to draft purpose, approach, and intention from the CRM event/campaign record. */
export async function draftLandscapePurpose(input: {
  source: LandscapeSource;
  name: string;
  sectors: string[];
  portcos: string[];
  notes?: string;
  location?: string;
  start?: string;
  end?: string;
  campaignPurpose?: string;
  format?: string;
}): Promise<{ ok: true; draft: LandscapePurposeDraft } | { ok: false; error: string }> {
  const details = await resolvePortcoDetails(input.portcos);
  const portcoLines = details
    .map((p) => `- ${p.name}${p.sector ? ` (${p.sector})` : ""}${p.summary ? `: ${p.summary}` : ""}`)
    .join("\n");

  const user = [
    `Type: ${input.source === "event" ? "Event" : "Outreach Campaign"}`,
    `Name: ${input.name}`,
    input.campaignPurpose ? `Campaign type: ${input.campaignPurpose}` : "",
    input.format ? `Format: ${input.format}` : "",
    input.start ? `Dates: ${input.start}${input.end && input.end !== input.start ? ` to ${input.end}` : ""}` : "",
    input.location ? `Location: ${input.location}` : "",
    input.sectors.length ? `Sectors: ${input.sectors.join(", ")}` : "",
    portcoLines ? `Featured Portfolio Companies:\n${portcoLines}` : "",
    input.notes?.trim() ? `Notes / Context:\n${input.notes.trim().slice(0, 2500)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callGeminiJSON<{ purpose?: string; approach?: string; intention?: string }>(
    PURPOSE_SYSTEM,
    user,
    900,
  );
  if (!res.ok || !res.data) {
    return { ok: false, error: res.error || "V.I.C. could not draft the brief." };
  }
  return {
    ok: true,
    draft: {
      purpose: (res.data.purpose || "").trim(),
      approach: (res.data.approach || "").trim(),
      intention: (res.data.intention || "").trim(),
    },
  };
}

const CATEGORIES_SYSTEM = `You are V.I.C., the AI assistant for Dell Technologies Capital (DTC).
Group the provided Portfolio Companies into a clean landscape grid of 2 to 5 thematic categories.
Rules:
- Use ONLY the exact company names given in the input list. Never invent companies.
- Place every provided company into at least one category (prefer one best-fit category per company).
- Layout grid uses 1-based row, column (1..3), and span (1..3); column + span must be <= 4 so boxes never extend past the third column, and boxes on the same row must not overlap.
Return strict JSON:
{
  "categories": [
    { "name": "Short category title", "description": "1 concise sentence", "row": 1, "column": 1, "span": 2, "companies": ["Exact Company Name"] }
  ]
}`;

/** Optional V.I.C. category suggestion for the Landscape step. */
export async function suggestLandscapeCategories(input: {
  name: string;
  purpose: string;
  approach: string;
  intention: string;
  sectors: string[];
  portcos: string[];
}): Promise<{ ok: true; categories: LandscapeCategoryDraft[] } | { ok: false; error: string }> {
  const details = await resolvePortcoDetails(input.portcos);
  if (!details.length) {
    return { ok: false, error: "Add at least one portfolio company before asking V.I.C. to suggest categories." };
  }
  const allowedByLower = new Map(details.map((d) => [d.name.toLowerCase(), d.name]));

  const user = [
    `Landscape: ${input.name}`,
    input.purpose ? `Purpose: ${input.purpose}` : "",
    input.intention ? `Intention: ${input.intention}` : "",
    input.approach ? `Approach: ${input.approach}` : "",
    input.sectors.length ? `Sectors: ${input.sectors.join(", ")}` : "",
    `Companies to organize (use exact names):\n${details
      .map((d) => `- ${d.name}${d.domain ? ` [${d.domain}]` : ""}${d.sector ? ` (${d.sector})` : ""}${d.summary ? `: ${d.summary}` : ""}`)
      .join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callGeminiJSON<{ categories?: LandscapeCategoryDraft[] }>(CATEGORIES_SYSTEM, user, 1400);
  if (!res.ok || !res.data?.categories?.length) {
    return { ok: false, error: res.error || "V.I.C. could not suggest categories." };
  }

  const sanitized: LandscapeCategoryDraft[] = [];
  for (const cat of res.data.categories) {
    const name = (cat.name || "").trim();
    if (!name) continue;
    const companies = [
      ...new Set(
        (cat.companies ?? [])
          .map((c) => allowedByLower.get(String(c || "").trim().toLowerCase()))
          .filter((x): x is string => Boolean(x)),
      ),
    ];
    if (!companies.length) continue;
    sanitized.push({
      name,
      description: (cat.description || "").trim(),
      row: Math.max(1, Math.min(6, Math.trunc(Number(cat.row) || 1))),
      column: Math.max(1, Math.min(3, Math.trunc(Number(cat.column) || 1))),
      span: Math.max(1, Math.min(3, Math.trunc(Number(cat.span) || 2))),
      companies,
    });
  }

  if (!sanitized.length) {
    return { ok: false, error: "V.I.C. did not return valid categories for these companies." };
  }
  return { ok: true, categories: sanitized };
}

const SUGGEST_PORTCOS_SYSTEM = `You are V.I.C., the AI assistant for Dell Technologies Capital (DTC).
Review the active DTC portfolio companies and recommend the strongest ADDITIONAL companies to include in this event or campaign landscape.
Rules:
- Recommend ONLY companies from the provided "Available Active Portfolio Companies" list, using their EXACT names.
- Never recommend any company already listed under "Already Included".
- Rank by real product fit to the event/campaign theme, audience, sectors, and categories (not superficial keyword overlap).
- Write a crisp 1-sentence reason grounded in what the company actually builds.
- If categories are provided, optionally set "suggestedCategory" to the exact best-matching category name.
- Return 5 to 10 high-signal recommendations (or fewer if fewer truly fit).
Return strict JSON:
{
  "suggestions": [
    { "name": "Exact Company Name", "reason": "One concise sentence on why it fits.", "suggestedCategory": "Optional Exact Category Name" }
  ]
}`;

/** Ask V.I.C. to recommend additional active portfolio companies for an event/campaign landscape. */
export async function suggestAdditionalPortcos(input: {
  source: LandscapeSource;
  name: string;
  purpose: string;
  approach: string;
  intention: string;
  sectors: string[];
  selectedPortcos: string[];
  categories?: Array<{ name: string; description?: string }>;
  focusHint?: string;
}): Promise<{ ok: true; suggestions: LandscapePortcoSuggestion[] } | { ok: false; error: string }> {
  const activeCatalog = await loadActivePortcoCatalog();
  if (!activeCatalog.length) {
    return { ok: false, error: "Could not load active portfolio companies." };
  }

  const selectedLower = new Set(input.selectedPortcos.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const candidates = activeCatalog.filter((c) => !selectedLower.has(c.name.toLowerCase()));
  if (!candidates.length) {
    return { ok: true, suggestions: [] };
  }

  const categoryLines = (input.categories ?? [])
    .filter((c) => c.name.trim())
    .map((c) => `- ${c.name.trim()}${c.description?.trim() ? `: ${c.description.trim()}` : ""}`)
    .join("\n");

  const catalogLines = candidates
    .map(
      (c) =>
        `- ${c.name}${c.domain ? ` [${c.domain}]` : ""}${c.sector ? ` (${c.sector})` : ""}${
          c.summary ? `: ${c.summary.slice(0, 150)}` : ""
        }`,
    )
    .join("\n");

  const user = [
    `Type: ${input.source === "event" ? "Event" : "Campaign"}`,
    `Name: ${input.name}`,
    input.purpose ? `Purpose: ${input.purpose}` : "",
    input.intention ? `Intention: ${input.intention}` : "",
    input.approach ? `Approach: ${input.approach}` : "",
    input.sectors.length ? `Sectors: ${input.sectors.join(", ")}` : "",
    input.focusHint?.trim() ? `Additional guidance from team: ${input.focusHint.trim()}` : "",
    input.selectedPortcos.length ? `Already Included (do NOT suggest these): ${input.selectedPortcos.join(", ")}` : "",
    categoryLines ? `Existing Landscape Categories:\n${categoryLines}` : "",
    `Available Active Portfolio Companies (use EXACT names):\n${catalogLines}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callGeminiJSON<{
    suggestions?: Array<{ name?: string; reason?: string; suggestedCategory?: string }>;
  }>(SUGGEST_PORTCOS_SYSTEM, user, 1400);

  if (!res.ok || !res.data) {
    return { ok: false, error: res.error || "V.I.C. could not suggest portfolio companies." };
  }

  const suggestions = sanitizePortcoSuggestions(
    res.data.suggestions ?? [],
    activeCatalog,
    input.selectedPortcos,
    (input.categories ?? []).map((c) => c.name),
    10,
  );
  return { ok: true, suggestions };
}

/** Create an event via the Luma Public API and resolve its shareable URL. */
export async function createLumaEvent(
  input: LumaEventInput,
): Promise<{ ok: true; url: string; eventId: string } | { ok: false; error: string }> {
  const apiKey = (process.env["LUMA_API_KEY"] ?? "").trim();
  if (!apiKey) {
    return {
      ok: false,
      error: "LUMA_API_KEY is not configured yet. Add your Luma Plus API key in project secrets first.",
    };
  }

  const body = buildLumaCreateBody(input);
  try {
    const res = await fetch(LUMA_CREATE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-luma-api-key": apiKey,
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, error: `Luma API redirected (${res.status}).` };
    }
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[luma] create failed [${res.status}]: ${text}`);
      return { ok: false, error: `Luma API error [${res.status}]: ${text.slice(0, 240) || "Could not create event"}` };
    }

    const data = JSON.parse(text) as {
      id?: string;
      api_id?: string;
      url?: string;
      event?: { id?: string; api_id?: string; url?: string };
    };
    const eventId = data.id || data.api_id || data.event?.id || data.event?.api_id || "";
    let url = (data.url || data.event?.url || "").trim();

    // Luma v1 /events/create returns { id }; look up the canonical URL via /v1/events/get.
    if (!url && eventId) {
      const lookup = await fetch(`${LUMA_GET_URL}?event_id=${encodeURIComponent(eventId)}`, {
        method: "GET",
        headers: { Accept: "application/json", "x-luma-api-key": apiKey },
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
      if (lookup.ok) {
        const detail = (await lookup.json()) as { url?: string; event?: { url?: string } };
        url = (detail.url || detail.event?.url || "").trim();
      }
    }

    if (!url) {
      return {
        ok: false,
        error: eventId
          ? `Luma created event (${eventId}), but did not return a public URL.`
          : "Luma did not return an event URL.",
      };
    }
    return { ok: true, url, eventId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not reach Luma API." };
  }
}

/** Collect deduplicated lowercase emails for an event (tracker attendees + CRM tags + Network/Prospect links). */
export async function collectEventAttendeeEmails(eventUrid: string): Promise<string[]> {
  const [events, attendees, contacts, prospects] = await Promise.all([
    readPlannerEvents().catch(() => []),
    readAttendees().catch(() => []),
    buildContacts().catch(() => []),
    buildTargets().catch(() => []),
  ]);
  const event = events.find((e) => e.urid === eventUrid);
  if (!event) {
    return normalizeEmailList(attendees.filter((a) => a.eventUrid === eventUrid).map((a) => a.email));
  }
  const refNames = eventReferenceNames(event);
  const tags = await readEventTagRows(refNames).catch(() => []);
  const people = eventPeople(event, attendees, contacts, prospects, tags);
  return normalizeEmailList([
    ...people.map((p) => p.email),
    ...attendees.filter((a) => a.eventUrid === eventUrid).map((a) => a.email),
    ...tags.map((t) => t.email),
  ]);
}

/** Collect deduplicated lowercase emails for a campaign's members. */
export async function collectCampaignMemberEmails(campaignId: string): Promise<string[]> {
  const members = await listMembers(campaignId).catch(() => []);
  return normalizeEmailList(members.map((m) => m.email));
}

/** Load wizard prefill details (resolved PortCos, attendee count, Luma secret readiness). */
export async function getLandscapeWizardContext(input: {
  source: LandscapeSource;
  id: string;
  portcos: string[];
}): Promise<{
  portcos: LandscapePortcoOption[];
  availablePortcos: LandscapePortcoOption[];
  attendeeCount: number;
  lumaConfigured: boolean;
  secretConfigured: boolean;
}> {
  const [portcos, availablePortcos, emails] = await Promise.all([
    resolvePortcoDetails(input.portcos),
    loadActivePortcoCatalog(),
    input.source === "event" ? collectEventAttendeeEmails(input.id) : collectCampaignMemberEmails(input.id),
  ]);
  return {
    portcos: portcos.map(({ name, urid, domain, sector, summary }) => ({ name, urid, domain, sector, summary })),
    availablePortcos,
    attendeeCount: emails.length,
    lumaConfigured: isLumaConfigured(),
    secretConfigured: landscapesSecret().length >= 16,
  };
}

/** Create or update a landscape in DTC Landscapes and persist returned URLs back to the CRM record. */
export async function createOrUpdateEventLandscape(
  input: {
    source: LandscapeSource;
    id: string;
    name: string;
    purpose: string;
    approach: string;
    intention: string;
    start?: string;
    end?: string;
    location?: string;
    luma_url?: string;
    sectors: string[];
    portcos: string[];
    categories?: LandscapeCategoryDraft[];
  },
  by: string,
): Promise<
  | {
      ok: true;
      slug: string;
      created: boolean;
      url: string;
      lumaUrl: string;
      warnings: string[];
      portcoCount: number;
      attendeeCount: number;
      crmSaveWarning?: string;
    }
  | { ok: false; error: string }
> {
  const secret = landscapesSecret();
  if (!secret) {
    return { ok: false, error: "LANDSCAPES_SYNC_SECRET is not configured on the CRM server." };
  }

  const [resolvedPortcos, attendeeEmails] = await Promise.all([
    resolvePortcoDetails(input.portcos),
    input.source === "event" ? collectEventAttendeeEmails(input.id) : collectCampaignMemberEmails(input.id),
  ]);

  // Map category company names to canonical URIDs/names when resolved.
  const nameToId = new Map(resolvedPortcos.map((p) => [p.name.toLowerCase(), p.urid || p.name]));
  const mappedCategories = input.categories?.map((cat) => ({
    ...cat,
    companies: cat.companies.map((c) => nameToId.get(c.trim().toLowerCase()) || c.trim()),
  }));

  const payload = buildEventLandscapePayload({
    source: input.source,
    id: input.id,
    name: input.name,
    purpose: input.purpose,
    approach: input.approach,
    intention: input.intention,
    ...(input.start ? { start: input.start } : {}),
    ...(input.end ? { end: input.end } : {}),
    ...(input.location ? { location: input.location } : {}),
    ...(input.luma_url ? { luma_url: input.luma_url } : {}),
    sectors: input.sectors,
    portcos: resolvedPortcos.map((p) => p.urid || p.name),
    attendee_emails: attendeeEmails,
    ...(mappedCategories && mappedCategories.length ? { categories: mappedCategories } : {}),
  });

  const endpoint = eventLandscapeEndpoint();
  let responseBody: {
    ok?: boolean;
    slug?: string;
    created?: boolean;
    url?: string;
    warnings?: string[];
    error?: string;
  };
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`,
        "x-landscapes-secret": secret,
      },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(45_000),
    });
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, error: `DTC Landscapes redirected (${res.status}).` };
    }
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      return {
        ok: false,
        error: `DTC Landscapes returned HTTP ${res.status}${text ? `: ${text.slice(0, 240)}` : ""}`,
      };
    }
    responseBody = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not reach DTC Landscapes." };
  }

  if (!responseBody.ok || !responseBody.url) {
    return { ok: false, error: responseBody.error || "DTC Landscapes did not return a landscape URL." };
  }

  const landscapeUrl = responseBody.url.trim();
  const lumaUrl = (input.luma_url || "").trim();
  let crmSaveWarning: string | undefined;

  // Persist returned landscape URL and Luma URL back onto the CRM event or campaign.
  try {
    if (input.source === "event") {
      const patch: { landscapeUrl: string; lumaUrl?: string } = { landscapeUrl };
      if (lumaUrl) patch.lumaUrl = lumaUrl;
      await updatePlannerEvent(input.id, patch, "");
    } else {
      const campaigns = await listCampaigns().catch(() => []);
      if (campaigns.some((c) => c.id === input.id)) {
        await saveCampaign(
          {
            id: input.id,
            landscapeUrl,
            ...(lumaUrl ? { lumaUrl } : {}),
          },
          by,
        );
      }
    }
  } catch (err) {
    crmSaveWarning = `Landscape created, but saving URLs to CRM failed: ${err instanceof Error ? err.message : String(err)}`;
    console.error("[event-landscape] CRM save failed", err);
  }

  await logOpsEvent({
    action: "sync",
    source: "landscapes",
    status: "ok",
    summary: `${responseBody.created ? "Created" : "Updated"} ${input.source} landscape "${input.name}" (${landscapeUrl})`,
    records: payload.portcos.length,
    details: {
      by,
      source: input.source,
      id: input.id,
      slug: responseBody.slug || "",
      attendees: attendeeEmails.length,
    },
  }).catch(() => undefined);

  const result: {
    ok: true;
    slug: string;
    created: boolean;
    url: string;
    lumaUrl: string;
    warnings: string[];
    portcoCount: number;
    attendeeCount: number;
    crmSaveWarning?: string;
  } = {
    ok: true,
    slug: responseBody.slug || "",
    created: Boolean(responseBody.created),
    url: landscapeUrl,
    lumaUrl,
    warnings: Array.isArray(responseBody.warnings) ? responseBody.warnings : [],
    portcoCount: payload.portcos.length,
    attendeeCount: attendeeEmails.length,
  };
  if (crmSaveWarning) result.crmSaveWarning = crmSaveWarning;
  return result;
}

/**
 * Check whether an email belongs to a CRM contact (Network or Prospecting),
 * or to an attendee of the given event_urid / member of the given campaign_id.
 * Strictly returns a boolean — never exposes contact details.
 */
export async function checkNetworkEmailAllowed(input: {
  email: string;
  event_urid?: string;
  campaign_id?: string;
}): Promise<boolean> {
  const needle = input.email.trim().toLowerCase();
  if (!needle) return false;

  const [contacts, targets] = await Promise.all([
    buildContacts().catch(() => []),
    buildTargets().catch(() => []),
  ]);

  if (
    isEmailAllowedForNetworkCheck(needle, [
      contacts.map((c) => c.email),
      targets.map((t) => t.email),
    ])
  ) {
    return true;
  }

  if (input.event_urid) {
    const eventEmails = await collectEventAttendeeEmails(input.event_urid);
    if (isEmailAllowedForNetworkCheck(needle, [eventEmails])) return true;
  }

  if (input.campaign_id) {
    const campaignEmails = await collectCampaignMemberEmails(input.campaign_id);
    if (isEmailAllowedForNetworkCheck(needle, [campaignEmails])) return true;
  }

  return false;
}