// Short tagline + long description shown for a PortCo. Human-authored only.
import { firstSentence } from "./portco-list";

export interface PortcoDescriptions { tagline: string; description: string }

const clean = (s: string | undefined) => (s || "").replace(/\r\n?/g, "\n").trim();

/**
 * The two stored fields win. Only a company with neither field filled falls back
 * to its old single summary, so nothing goes blank before the edited list is loaded.
 */
export function shownDescriptions(tagline: string | undefined, long: string | undefined, legacy: string | undefined): PortcoDescriptions {
  const t = clean(tagline).replace(/\s+/g, " ");
  const d = clean(long);
  if (t || d) return { tagline: t, description: d };
  const old = clean(legacy);
  return { tagline: firstSentence(old), description: old };
}

export type DescriptionSave =
  | { ok: true; changes: { field: string; before: string; after: string }[] }
  | { ok: false; error: string };

/** Refuse a save when someone else changed a field since this editor opened it. */
export function planDescriptionSave(current: PortcoDescriptions, expected: PortcoDescriptions, next: PortcoDescriptions): DescriptionSave {
  const want = { tagline: clean(next.tagline).replace(/\s+/g, " "), description: clean(next.description) };
  const changes: { field: string; before: string; after: string }[] = [];
  for (const [key, field] of [["tagline", "Short Tagline"], ["description", "Long Description"]] as const) {
    if (current[key] !== clean(expected[key]) && current[key] !== want[key])
      return { ok: false, error: `${field} was changed by someone else. Reload the company and try again.` };
    if (current[key] !== want[key]) changes.push({ field, before: current[key], after: want[key] });
  }
  return { ok: true, changes };
}

export interface ListMatch { name: string; tagline: string; description: string }

/** Match pasted list rows to companies by exact (case/space-insensitive) name; anything else is reported. */
export function matchDescriptionList(rows: ListMatch[], companyNames: string[]) {
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const byKey = new Map<string, string[]>();
  for (const n of companyNames) byKey.set(key(n), [...(byKey.get(key(n)) || []), n]);
  const matched: (ListMatch & { company: string })[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const hits = byKey.get(key(r.name)) || [];
    const hit = hits[0];
    if (hits.length !== 1 || !hit || seen.has(key(r.name))) { unmatched.push(r.name); continue; }
    seen.add(key(r.name));
    matched.push({ ...r, company: hit });
  }
  const missing = companyNames.filter((n) => !seen.has(key(n)));
  return { matched, unmatched, missing };
}
