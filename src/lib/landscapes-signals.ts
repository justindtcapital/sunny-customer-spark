// Public company news sent to DTC Landscapes with each PortCo. Pure and
// browser-safe. Only whitelisted public fields leave the CRM; a record that
// cannot meet the Landscapes field rules is left out rather than sent, because
// Landscapes rejects a company's whole list when one entry is invalid.
import { storedHeadline } from "./signal-headline";
import { signalCompanyKey } from "./signal-company";

export interface LandscapesCompanySignal {
  id: string;
  /** UTC calendar date, YYYY-MM-DD. */
  date: string;
  title: string;
  summary: string | null;
  category: string | null;
  source_url: string | null;
}

/** The stored-signal fields this module reads; everything else is ignored. */
export interface LandscapesSignalInput {
  id: string;
  dateFound: string;
  type: string;
  person?: string;
  email?: string;
  company: string;
  category?: string;
  signal?: string;
  sourceUrl?: string;
  subject?: string;
  docUrl?: string;
  headline?: string;
}

export const LANDSCAPES_SIGNALS_PER_COMPANY = 500;
const TITLE_MAX = 500;
const SUMMARY_MAX = 5000;
const CATEGORY_MAX = 100;

const clean = (s?: string) => (s || "").replace(/\s+/g, " ").trim();

/** A real UTC calendar date as YYYY-MM-DD, or null (no impossible dates). */
export function landscapesSignalDate(raw: string): string | null {
  const t = (raw || "").trim();
  if (!t) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(t);
  let d: Date;
  if (iso) {
    const [y, m, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    d = new Date(Date.UTC(y, m - 1, day));
    if (d.getUTCFullYear() !== y || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== day) return null;
    // A full timestamp names an instant; its UTC day is the date.
    if (t.length > 10) {
      const instant = new Date(t);
      if (!Number.isNaN(instant.getTime())) d = instant;
    }
  } else {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
    if (us) {
      const [m, day, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
      d = new Date(Date.UTC(y, m - 1, day));
      if (d.getUTCFullYear() !== y || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== day) return null;
    } else {
      d = new Date(t);
      if (Number.isNaN(d.getTime())) return null;
    }
  }
  const y = d.getUTCFullYear();
  if (y < 1990 || y > 2100) return null;
  return d.toISOString().slice(0, 10);
}

const PRIVATE_HOST = /(^|\.)(google\.com|googleusercontent\.com|dt-capital\.net|lovable\.app|lovable\.dev|lovableproject\.com|localhost|local|internal)$/i;
const SEARCH_HOST = /(^|\.)(bing\.com|duckduckgo\.com|search\.yahoo\.com|perplexity\.ai)$/i;

/** True for Google Drive / Docs links: the text behind them is a private document. */
export function isPrivateDocumentUrl(raw?: string): boolean {
  return /^https?:\/\/(drive|docs|sites|mail)\.google\.com\//i.test((raw || "").trim());
}

/** A public http(s) article link, or null. Never Drive/Docs, the CRM, or a search page. */
export function landscapesSourceUrl(raw?: string): string | null {
  const t = (raw || "").trim();
  if (!t || t.length > 2000 || /\s/.test(t)) return null;
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  if (PRIVATE_HOST.test(host) || SEARCH_HOST.test(host)) return null;
  if (/^\/search\b/i.test(url.pathname)) return null;
  return url.href;
}

/** One stored record as the public Landscapes shape, or null when it must not be sent. */
export function toLandscapesSignal(s: LandscapesSignalInput): LandscapesCompanySignal | null {
  if (s.type !== "awareness") return null;
  // People records and anything derived from a private document stay in the CRM.
  if (clean(s.person) || clean(s.email)) return null;
  if (clean(s.docUrl) || isPrivateDocumentUrl(s.sourceUrl)) return null;
  const id = (s.id || "").trim();
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) return null;
  const date = landscapesSignalDate(s.dateFound);
  if (!date) return null;
  const summary = clean(s.signal);
  const title = clean(
    storedHeadline({ type: s.type, headline: s.headline, subject: s.subject, signal: s.signal, company: s.company }),
  ).slice(0, TITLE_MAX).trim();
  // storedHeadline falls back to "<Company> update" when there is no public text at all.
  if (!title || (!summary && !clean(s.headline) && !clean(s.subject))) return null;
  const category = clean(s.category);
  return {
    id,
    date,
    title,
    summary: summary ? summary.slice(0, SUMMARY_MAX) : null,
    category: category && category.length <= CATEGORY_MAX ? category : null,
    source_url: landscapesSourceUrl(s.sourceUrl),
  };
}

/**
 * Public signals per company, keyed by signalCompanyKey(company name) — exact
 * names only, no fuzzy matching. Newest first, last 12 months, capped per
 * company, one entry per stored ID.
 */
export function landscapesSignalsByCompany(
  signals: ReadonlyArray<LandscapesSignalInput>,
  now: Date = new Date(),
): Map<string, LandscapesCompanySignal[]> {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  const out = new Map<string, LandscapesCompanySignal[]>();
  const seen = new Set<string>();
  for (const stored of signals) {
    const key = signalCompanyKey(stored.company || "");
    if (!key) continue;
    const signal = toLandscapesSignal(stored);
    if (!signal || signal.date < cutoff) continue;
    const dedupe = `${key}|${signal.id}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const list = out.get(key);
    if (list) list.push(signal);
    else out.set(key, [signal]);
  }
  for (const [key, list] of out) {
    list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id.localeCompare(b.id)));
    out.set(key, list.slice(0, LANDSCAPES_SIGNALS_PER_COMPANY));
  }
  return out;
}
