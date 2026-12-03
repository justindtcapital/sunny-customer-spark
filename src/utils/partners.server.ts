// Partners live in their own "Partners" sheet tab. Contacts are linked to a
// partner by company match at read time, so Network/Prospecting rows are never
// edited or moved — every existing and future contact is tagged automatically.

import { appendSheetRow, appendSheetRows, ensureColumn, ensureTab, fetchSheetTab, updateSheetCells } from "./sheets.server";
import { SEED_PARTNERS, matchPartner, normalizeCategory, type Partner, type PartnerCategory } from "@/lib/partners";
import { createRequestState } from "./request-state.server";
import { linkContactsByDomain, parseDomainList, validateDomainAliases } from "@/lib/company-domains";
import { partnerConnections, partnerRecords, type PartnerConnection } from "@/lib/partner-introductions";
import { partnerNextSteps, type PartnerActionLink } from "@/lib/partner-actions";
import type { ActionContext } from "@/components/actions/ActionComposer";

const TAB = "Partners";
const HEADERS = ["Name", "Category", "Website", "Notes", "Aliases", "Created", "Summary", "Location"];
const RENAMES: Record<string, string> = { arctic: "Arctiq" };

function colLetter(i: number): string {
  let n = i + 1, out = "";
  while (n > 0) { const m = (n - 1) % 26; out = String.fromCharCode(65 + m) + out; n = Math.floor((n - 1) / 26); }
  return out;
}

let reconciled = false;
const reconciliationState = createRequestState(() => ({ pending: null as Promise<void> | null }));
/** Bring sheet rows up to date with the seed list: renames, blank websites, new partners. Never overwrites a filled cell. */
function reconcile(rows: string[][]): Promise<void> {
  if (reconciled) return Promise.resolve();
  const state = reconciliationState();
  if (state.pending) return state.pending;
  state.pending = (async () => {
    await ensureColumn(TAB, "Summary");
    await ensureColumn(TAB, "Location");
    const h = (rows[0] || []).map((x) => (x || "").trim().toLowerCase());
    const ni = h.indexOf("name"), wi = h.indexOf("website");
    const updates: { range: string; value: string }[] = [];
    const have = new Set<string>();
    rows.slice(1).forEach((r, i) => {
      const rowNo = i + 2;
      let name = (r[ni] || "").trim();
      const renamed = RENAMES[name.toLowerCase()];
      if (renamed) { updates.push({ range: `${colLetter(ni)}${rowNo}`, value: renamed }); name = renamed; }
      have.add(name.toLowerCase());
      const seed = SEED_PARTNERS.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (seed?.website && wi >= 0 && !(r[wi] || "").trim()) updates.push({ range: `${colLetter(wi)}${rowNo}`, value: seed.website });
    });
    if (updates.length) await updateSheetCells(TAB, updates);
    const missing = SEED_PARTNERS.filter((p) => !have.has(p.name.toLowerCase()));
    if (missing.length) {
      const now = new Date().toISOString();
      await appendSheetRows(TAB, missing.map((p) => [p.name, p.category, p.website, "", (p.aliases || []).join(", "), now]));
    }
    reconciled = true;
  })().catch((e) => { console.error("[partners] reconcile failed:", e); })
    .finally(() => { state.pending = null; });
  return state.pending;
}

export async function listPartners(): Promise<Partner[]> {
  await ensureTab(TAB, HEADERS);
  let rows = await fetchSheetTab(TAB);
  if (rows.length <= 1) {
    const now = new Date().toISOString();
    await appendSheetRows(TAB, SEED_PARTNERS.map((p) => [p.name, p.category, p.website, "", (p.aliases || []).join(", "), now]));
    return SEED_PARTNERS.map((p) => ({ ...p, notes: "", aliases: p.aliases || [] }));
  }
  await reconcile(rows);
  rows = await fetchSheetTab(TAB);
  const h = (rows[0] || []).map((x) => (x || "").trim().toLowerCase());
  const at = (r: string[], k: string) => ((h.indexOf(k) >= 0 ? r[h.indexOf(k)] : "") || "").trim();
  rows = rows.slice(1);
  const seen = new Set<string>();
  const out: Partner[] = [];
  for (const r of rows) {
    const name = at(r, "name");
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({
      name, category: normalizeCategory(at(r, "category")), website: at(r, "website"), notes: at(r, "notes"),
      aliases: at(r, "aliases").split(/\s*,\s*/).filter(Boolean),
      summary: at(r, "summary"), location: at(r, "location"),
      domainAliases: parseDomainList(at(r, "email domains")),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function addPartner(input: { name: string; category: PartnerCategory; website?: string; notes?: string }): Promise<Partner> {
  const name = input.name.trim();
  if (!name) throw new Error("Partner name is required");
  const existing = await listPartners();
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already a partner`);
  const p: Partner = { name, category: normalizeCategory(input.category), website: (input.website || "").trim(), notes: (input.notes || "").trim(), aliases: [] };
  await appendSheetRow(TAB, [p.name, p.category, p.website, p.notes, "", new Date().toISOString()]);
  return p;
}

export interface PartnerContact { name: string; email: string; company: string; title?: string; where: "Network" | "Prospecting"; via?: string }

/** Partner for a person: company-name match first, else an exact website/verified email domain. */
function partnerFor(p: { company: string; email: string }, partners: Partner[]): { partner: Partner; via?: string } | null {
  const byName = matchPartner(p.company, partners);
  if (byName) return { partner: byName };
  for (const partner of partners) {
    const hit = linkContactsByDomain([p], { name: partner.name, website: partner.website, domainAliases: partner.domainAliases })[0];
    if (hit) return { partner, via: hit.via };
  }
  return null;
}

/** Save verified email domains for a partner (rejects shared providers and domains another partner owns). */
export async function setPartnerDomains(name: string, domains: string[]): Promise<{ domains: string[]; rejected: { domain: string; reason: string }[] }> {
  const partners = await listPartners();
  const self = partners.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (!self) throw new Error(`${name} isn't a partner`);
  const check = validateDomainAliases(domains, { name: self.name, website: self.website }, partners.map((p) => ({ name: p.name, website: p.website, domainAliases: p.domainAliases })));
  await ensureColumn(TAB, "Email Domains");
  const rows = await fetchSheetTab(TAB);
  const h = (rows[0] || []).map((x) => (x || "").trim().toLowerCase());
  const ni = h.indexOf("name"), di = h.indexOf("email domains");
  const idx = rows.findIndex((r, i) => i > 0 && (r[ni] || "").trim().toLowerCase() === self.name.toLowerCase());
  if (idx < 1 || di < 0) throw new Error("Couldn't find the partner row");
  await updateSheetCells(TAB, [{ range: `${colLetter(di)}${idx + 1}`, value: check.accepted.join(", ") }]);
  return { domains: check.accepted, rejected: check.rejected };
}
export interface PartnerActivity { recordId: string; date: string; title: string; summary: string; track: string; source: string; url: string; nextSteps: string[] }

export interface PartnerSummary { name: string; contacts: number }

/** Contact counts per partner for the list page. */
export async function partnerSummaries(): Promise<{ partners: Partner[]; counts: Record<string, number>; activity: Record<string, number> }> {
  const [partners, { peopleDirectory }] = await Promise.all([listPartners(), import("./notes-inbox.server")]);
  const people = await peopleDirectory();
  const counts: Record<string, number> = {};
  for (const p of people) {
    const m = partnerFor(p, partners)?.partner;
    if (m) {
      counts[m.name] = (counts[m.name] || 0) + 1;
    }
  }
  // Reviewed notes/emails tagged to each partner (directly or on a next step).
  const activity: Record<string, number> = {};
  try {
    const { reviewMap } = await import("./notes-inbox.server");
    const { listKnowledgeRecords } = await import("./knowledge.server");
    const [records, reviews] = await Promise.all([listKnowledgeRecords(), reviewMap()]);
    for (const partner of partners) {
      const contacts = people.filter((p) => partnerFor(p, partners)?.partner.name === partner.name);
      activity[partner.name] = partnerRecords(records, reviews, partner.name, contacts).length;
    }
  } catch { /* review state unavailable */ }
  return { partners, counts, activity };
}

export async function partnerDetail(name: string): Promise<{ partner: Partner | null; contacts: PartnerContact[]; activity: PartnerActivity[]; connections: PartnerConnection[]; actionLinks: PartnerActionLink[]; nextStepActions: ActionContext[] }> {
  const partners = await listPartners();
  const partner = partners.find((p) => p.name.toLowerCase() === name.trim().toLowerCase()) || null;
  if (!partner) return { partner: null, contacts: [], activity: [], connections: [], actionLinks: [], nextStepActions: [] };
  if (!partner.summary && partner.website) {
    const prof = await describePartner(partner).catch((e) => { console.error("[partners] describe failed:", e); return null; });
    if (prof) Object.assign(partner, prof);
  }
  const { peopleDirectory, reviewMap } = await import("./notes-inbox.server");
  const { listKnowledgeRecords, listHarvestedActivities } = await import("./knowledge.server");
  const { buildPortfolioCompanies, fetchSheetTabIfExists } = await import("./sheets.server");
  const [people, records, reviews, harvested, portfolio, introRows] = await Promise.all([
    peopleDirectory(), listKnowledgeRecords(), reviewMap(), listHarvestedActivities(),
    buildPortfolioCompanies(), fetchSheetTabIfExists("PortCos Introduced"),
  ]);
  // Exclusive assignment across all partners so one person never shows under two.
  const contacts: PartnerContact[] = [];
  for (const p of people) {
    const hit = partnerFor(p, partners);
    if (hit?.partner.name === partner.name) contacts.push({ ...p, via: hit.via });
  }
  contacts.sort((a, b) => a.name.localeCompare(b.name));
  const activity: PartnerActivity[] = [];
  const key = partner.name.toLowerCase();
  for (const r of partnerRecords(records, reviews, partner.name, contacts)) {
    const rv = reviews.get(r.recordId);
    if (!rv || rv.status === "skipped") continue;
    const steps = (rv.nextSteps || []).filter((s) => (s as { partner?: string }).partner?.toLowerCase() === key);
    activity.push({
      recordId: r.recordId, date: r.date, title: r.title, summary: r.summary,
      track: rv.track || (rv.activityTracks || []).join(" / ") || (r.sourceType.startsWith("gmail-") ? "Email" : "Note"),
      source: r.sourceType.startsWith("gmail-") ? "Email" : "Note",
      url: r.sourceUrl || (r.textRef ? `https://drive.google.com/file/d/${r.textRef}/view` : ""),
      nextSteps: (steps.length ? steps : rv.nextSteps || []).map((s) => `${s.who ? `${s.who}: ` : ""}${s.action}`),
    });
  }
  activity.sort((a, b) => b.date.localeCompare(a.date));
  const connections = partnerConnections({ name: partner.name, contacts: people.filter((p) => partnerFor(p, partners)?.partner.name === partner.name),
    companyNames: portfolio.map((p) => p.name), introRows, records, reviews, activities: harvested });
  const contactEmails = new Set(contacts.map((p) => p.email.toLowerCase()).filter(Boolean));
  const actionLinks: PartnerActionLink[] = [...reviews].filter(([, r]) => r.status !== "skipped").map(([recordId, r]) => ({
    recordId,
    direct: !!r.partners?.some((p) => matchPartner(p, [partner])) || !!r.contacts?.some((e) => contactEmails.has(e.toLowerCase())),
    steps: (r.nextSteps || []).map((s) => ({ action: s.action, partner: s.partner || "" })),
  }));
  const nextStepActions = partnerNextSteps({ partner, contacts, records, reviews, activities: harvested });
  return { partner, contacts, activity, connections, actionLinks, nextStepActions };
}

/** Read the partner's homepage once and save a short summary + HQ location to the sheet. */
async function describePartner(p: Partner): Promise<{ summary: string; location: string } | null> {
  const key = process.env.LOVABLE_API_KEY;
  if (!key) return null;
  let text = "";
  try {
    const res = await fetch(p.website, { headers: { "User-Agent": "Mozilla/5.0 VenturePulse" }, signal: AbortSignal.timeout(10000) });
    const html = await res.text();
    text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 8000);
  } catch { /* site unreachable — model falls back to what it knows */ }
  const res = await fetch("https://ai.gateway.lovable.dev/v1/responses", {
    method: "POST",
    headers: { "Lovable-API-Key": key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Lovable-AIG-SDK": "fetch" },
    body: JSON.stringify({
      model: "openai/gpt-6-astra",
      stream: true,
      store: false,
      reasoning: { effort: "low" },
      instructions: "Describe the company in JSON. summary: 2 plain sentences on what it does and who it serves, no marketing fluff. location: headquarters as 'City, State/Country', or empty string if unknown.",
      input: `Company: ${p.name} (${p.website})\nHomepage text:\n${text || "(unavailable)"}`,
      text: { format: { type: "json_schema", name: "partner_profile", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["summary", "location"],
        properties: { summary: { type: "string" }, location: { type: "string" } },
      } } },
    }),
  });
  if (!res.ok || !res.body) throw new Error(`AI ${res.status}: ${await res.text()}`);
  let raw = "", buf = "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      try {
        const ev = JSON.parse(line.slice(5).trim()) as { type?: string; delta?: string };
        if (ev.type === "response.output_text.delta" && ev.delta) raw += ev.delta;
      } catch { /* [DONE] or keepalive */ }
    }
  }
  const out = JSON.parse(raw || "{}") as { summary?: string; location?: string };
  const summary = (out.summary || "").trim(), location = (out.location || "").trim();
  if (!summary) return null;
  const rows = await fetchSheetTab(TAB);
  const h = (rows[0] || []).map((x) => (x || "").trim().toLowerCase());
  const idx = rows.findIndex((r, i) => i > 0 && (r[h.indexOf("name")] || "").trim().toLowerCase() === p.name.toLowerCase());
  const si = h.indexOf("summary"), li = h.indexOf("location");
  if (idx > 0 && si >= 0 && li >= 0) {
    await updateSheetCells(TAB, [{ range: `${colLetter(si)}${idx + 1}`, value: summary }, { range: `${colLetter(li)}${idx + 1}`, value: location }]);
  }
  return { summary, location };
}
