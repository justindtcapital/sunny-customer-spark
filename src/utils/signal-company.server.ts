import { createServerOnlyFn } from "@tanstack/react-start";
import { confirmsSignalCompany, isExitedSignalCompany, signalCompanyKey, signalCompaniesWithProfiles, type SignalCompany } from "@/lib/signal-company";
import { normalizeDomain } from "@/lib/company-domains";
import { namesCompany } from "@/lib/google-news";

type Story = { company: string; sourceUrl: string };
type Evidence = { url: string; text: string; linkedDomains: string[] };
const cache = new Map<string, { expires: number; evidence: Evidence | null }>();

export const loadSignalPortfolio = createServerOnlyFn(async () => {
  const { buildPortfolioCompanies } = await import("./sheets.server");
  const { readProfiles } = await import("./portco-store.server");
  const [companies, profiles] = await Promise.all([buildPortfolioCompanies(), readProfiles()]);
  return signalCompaniesWithProfiles(companies, profiles);
});

function publicUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port))) return null;
    if (!host.includes(".") || /[:\[\]]/.test(host) || /^[\d.]+$/.test(host)
      || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host)) return null;
    return url;
  } catch { return null; }
}

async function articleEvidence(raw: string, signal: AbortSignal): Promise<Evidence | null> {
  const cached = cache.get(raw);
  if (cached && cached.expires > Date.now()) return cached.evidence;
  let url = publicUrl(raw);
  if (!url) return null;
  let evidence: Evidence | null = null;
  try {
    for (let hop = 0; hop < 4 && url; hop++) {
      const response: Response = await fetch(url.href, { redirect: "manual", signal, headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 VenturePulse" } });
      if (response.status >= 300 && response.status < 400) {
        const location: string | null = response.headers.get("location");
        await response.body?.cancel();
        url = location ? publicUrl(new URL(location, url).href) : null;
        continue;
      }
      if (!response.ok || !/html/i.test(response.headers.get("content-type") ?? "")) { await response.body?.cancel(); break; }
      const reader = response.body?.getReader();
      if (!reader) break;
      const decoder = new TextDecoder();
      let html = "";
      let bytes = 0;
      try {
        while (bytes < 400_000) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          html += decoder.decode(part.value, { stream: true });
        }
      } finally { await reader.cancel(); }
      // Only actual article hyperlinks count; model-written summaries, tracking
      // parameters, scripts and arbitrary domain-like text are not evidence.
      html = html.replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
      const linkedDomains: string[] = [];
      for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
        const href = match[1];
        if (!href) continue;
        try {
          const linked = publicUrl(new URL(href.replace(/&amp;/g, "&"), url).href);
          const domain = linked ? normalizeDomain(linked.href) : null;
          if (domain && !linkedDomains.includes(domain)) linkedDomains.push(domain);
        } catch { /* malformed hyperlink */ }
      }
      evidence = { url: url.href, text: html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "), linkedDomains };
      break;
    }
  } catch { /* unreadable or timed out = not confirmed */ }
  cache.set(raw, { expires: Date.now() + (evidence ? 12 * 3_600_000 : 5 * 60_000), evidence });
  while (cache.size > 800) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return evidence;
}

/** One bounded shared identity gate for scan, inbox and existing displayed rows. */
export const confirmedCompanySignals = createServerOnlyFn(async <T extends Story>(stories: T[], portfolio: SignalCompany[]): Promise<T[]> => {
  const companies = new Map(portfolio.map((company) => [signalCompanyKey(company.name), company]));
  const accepted = new Set<T>();
  const pending: { story: T; company: SignalCompany }[] = [];
  for (const story of stories) {
    const company = companies.get(signalCompanyKey(story.company));
    if (!company) { accepted.add(story); continue; }
    if (isExitedSignalCompany(company)) continue;
    if (confirmsSignalCompany(company, { url: story.sourceUrl })) accepted.add(story);
    else pending.push({ story, company });
  }
  const deadline = AbortSignal.timeout(8_000);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, pending.length) }, async () => {
    while (index < pending.length && !deadline.aborted) {
      const item = pending[index++];
      if (!item) break;
      const evidence = await articleEvidence(item.story.sourceUrl, AbortSignal.any([deadline, AbortSignal.timeout(4_000)]));
      if (evidence && namesCompany(evidence.text, item.company.name) && confirmsSignalCompany(item.company, evidence)) accepted.add(item.story);
    }
  }));
  return stories.filter((story) => accepted.has(story));
});