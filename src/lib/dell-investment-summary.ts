import { z } from "zod";
import { DELL_MOTIONS, parseAsks, type DellFilter, type DellMotion, type DellRow } from "./dell-leverage";
import { portCoKey } from "./portco-canonical";
import { investmentDate } from "./portco-investment";
import type { PortfolioCompany } from "./types";

/** Dell-facing investment metadata only — never carries DTC investment amounts, ownership, priorities or notes. */
export interface DellInvestmentFact {
  companyKey: string;
  company: string;
  roundDate: string;
  originalDate: string;
  stage: string;
}

export interface RecentDellInvestment {
  companyKey: string;
  company: string;
  motions: DellMotion[];
  date: string;
  stage: string;
  manual?: boolean;
}

export interface SearchableInvestmentCompany {
  companyKey: string;
  company: string;
  motions: DellMotion[];
  date: string;
  stage: string;
  alreadyIncluded: boolean;
  isHidden: boolean;
  isAuto: boolean;
}

export type InvestmentSection = "recent" | "watch" | "observations";
export const InvestmentSectionSchema = z.enum(["recent", "watch", "observations"]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MANUAL_TAG = /^\[(Sell-In|Sell-With|Both)\]\s*/i;

const safeDate = (raw: string | undefined): string => {
  if (!raw?.trim()) return "";
  try { return investmentDate(raw); } catch { return ""; }
};

export function formatInvestmentMonth(iso: string): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso);
  if (!match) return iso;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : iso;
}

/** Extracts only Dell-safe investment dates and stage from portfolio profiles. */
export function buildDellInvestmentFacts(
  companies: Pick<PortfolioCompany, "name" | "urid">[],
  profiles: Array<{ urid: string; company: string; fields: Record<string, string> }>,
): DellInvestmentFact[] {
  const byId = new Map(companies.filter((c) => c.urid).map((c) => [c.urid, c]));
  const byKey = new Map(companies.map((c) => [portCoKey(c.name), c]));
  const facts = new Map<string, DellInvestmentFact>();

  for (const c of companies) {
    const company = (c.name || "").trim();
    const key = portCoKey(company);
    if (!key || facts.has(key)) continue;
    facts.set(key, {
      companyKey: c.urid || key,
      company,
      roundDate: "",
      originalDate: "",
      stage: "",
    });
  }

  for (const profile of profiles) {
    const matched = (profile.urid ? byId.get(profile.urid) : undefined) ?? byKey.get(portCoKey(profile.company));
    const company = (matched?.name || profile.company || "").trim();
    const key = portCoKey(company);
    if (!key) continue;
    const roundDate = safeDate(profile.fields["Most Recent Round Date"]);
    const originalDate = safeDate(profile.fields["Original Investment Date"]);
    const stage = (profile.fields["Company Stage"] || "").trim();
    facts.set(key, {
      companyKey: matched?.urid || profile.urid || key,
      company,
      roundDate,
      originalDate,
      stage,
    });
  }
  return [...facts.values()];
}

function buildMotionMap(rows: Pick<DellRow, "company" | "motion">[]) {
  const motionsByKey = new Map<string, Set<DellMotion>>();
  const nameByKey = new Map<string, string>();
  for (const row of rows) {
    const key = portCoKey(row.company);
    if (!key) continue;
    if (!motionsByKey.has(key)) motionsByKey.set(key, new Set());
    motionsByKey.get(key)!.add(row.motion);
    if (!nameByKey.has(key)) nameByKey.set(key, row.company);
  }
  return { motionsByKey, nameByKey };
}

const latestDate = (...dates: string[]) => dates.filter(Boolean).sort().at(-1) ?? "";

const sortRecentInvestments = (a: RecentDellInvestment, b: RecentDellInvestment) => {
  if (a.date && b.date) return b.date.localeCompare(a.date) || a.company.localeCompare(b.company);
  if (a.date) return -1;
  if (b.date) return 1;
  return a.company.localeCompare(b.company);
};

/** Calendar-year investments for Dell-engaged portfolio companies plus any manually added companies. */
export function recentDellInvestments(
  rows: Pick<DellRow, "company" | "motion">[],
  facts: DellInvestmentFact[],
  year: number,
  motion: DellFilter["motion"] = "Both",
  addedCompanies: readonly string[] = [],
): RecentDellInvestment[] {
  const { motionsByKey, nameByKey } = buildMotionMap(rows);
  const addedSet = new Set(addedCompanies);
  const prefix = `${year}-`;
  const out: RecentDellInvestment[] = [];
  for (const fact of facts) {
    const key = portCoKey(fact.company);
    const motionSet = motionsByKey.get(key);
    const yearDate = latestDate(
      fact.roundDate.startsWith(prefix) ? fact.roundDate : "",
      fact.originalDate.startsWith(prefix) ? fact.originalDate : "",
    );
    const isAuto = Boolean(motionSet?.size && yearDate);
    const isAdded = addedSet.has(fact.companyKey);
    if (!isAuto && !isAdded) continue;
    const motions = motionSet ? DELL_MOTIONS.filter((m) => motionSet.has(m)) : [];
    if (!matchesInvestmentMotion(motions, motion)) continue;
    out.push({
      companyKey: fact.companyKey,
      company: fact.company || nameByKey.get(key) || key,
      motions,
      date: yearDate || latestDate(fact.roundDate, fact.originalDate),
      stage: fact.stage,
      ...(isAuto ? {} : { manual: true }),
    });
  }

  return out.sort(sortRecentInvestments);
}

/** Searches all portfolio companies so teammates can add extra companies to Recent investments. */
export function searchInvestmentCompanies(
  facts: DellInvestmentFact[],
  rows: Pick<DellRow, "company" | "motion">[],
  year: number,
  query: string,
  includedKeys: readonly string[],
  hiddenKeys: readonly string[],
  limit = 8,
): SearchableInvestmentCompany[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const { motionsByKey } = buildMotionMap(rows);
  const includedSet = new Set(includedKeys);
  const hiddenSet = new Set(hiddenKeys);
  const prefix = `${year}-`;

  const matches: SearchableInvestmentCompany[] = [];
  for (const fact of facts) {
    const name = fact.company.trim();
    if (!name || !name.toLowerCase().includes(q)) continue;
    const motionSet = motionsByKey.get(portCoKey(name));
    const motions = motionSet ? DELL_MOTIONS.filter((m) => motionSet.has(m)) : [];
    const yearDate = latestDate(
      fact.roundDate.startsWith(prefix) ? fact.roundDate : "",
      fact.originalDate.startsWith(prefix) ? fact.originalDate : "",
    );
    matches.push({
      companyKey: fact.companyKey,
      company: name,
      motions,
      date: yearDate || latestDate(fact.roundDate, fact.originalDate),
      stage: fact.stage,
      alreadyIncluded: includedSet.has(fact.companyKey),
      isHidden: hiddenSet.has(fact.companyKey),
      isAuto: Boolean(motionSet?.size && yearDate),
    });
  }

  return matches
    .sort((a, b) => {
      const aStarts = a.company.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.company.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || a.company.localeCompare(b.company);
    })
    .slice(0, limit);
}

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const containsPhrase = (text: string, phrase: string) => {
  const norm = normalize(phrase);
  return !!norm && ` ${normalize(text)} `.includes(` ${norm} `);
};

export function investmentBulletText(text: string): string {
  return text.replace(MANUAL_TAG, "");
}

export function editInvestmentBulletText(original: string, text: string): string {
  const tag = MANUAL_TAG.exec(original)?.[1];
  const cleanText = investmentBulletText(text);
  return tag ? `[${tag}] ${cleanText}` : cleanText;
}

/** Resolves bullet motion dots: manual tag wins, else explicit wording or mentioned Dell-workstream companies. */
export function investmentBulletMotions(text: string, rows: Pick<DellRow, "company" | "motion">[]): DellMotion[] {
  const manual = MANUAL_TAG.exec(text)?.[1]?.toLowerCase();
  if (manual === "both") return ["Sell-In", "Sell-With"];
  if (manual === "sell-in") return ["Sell-In"];
  if (manual === "sell-with") return ["Sell-With"];

  const explicitIn = /\bsell[\s-]*(?:in|to)\b/i.test(text);
  const explicitWith = /\bsell[\s-]*with\b/i.test(text);
  if (explicitIn || explicitWith) {
    return DELL_MOTIONS.filter((m) => (m === "Sell-In" ? explicitIn : explicitWith));
  }

  const found = new Set<DellMotion>();
  for (const row of rows) {
    if (row.company && containsPhrase(text, row.company)) found.add(row.motion);
  }
  return DELL_MOTIONS.filter((m) => found.has(m));
}

/** Cycles motion tag: Neutral -> Sell-In -> Sell-With -> Both -> Neutral. */
export function cycleInvestmentBulletMotion(text: string, rows: Pick<DellRow, "company" | "motion">[]): string {
  const current = investmentBulletMotions(text, rows);
  const body = investmentBulletText(text);
  if (current.length === 0) return `[Sell-In] ${body}`;
  if (current.length === 1 && current[0] === "Sell-In") return `[Sell-With] ${body}`;
  if (current.length === 1 && current[0] === "Sell-With") return `[Both] ${body}`;
  return body;
}

export function matchesInvestmentMotion(motions: DellMotion[], selected: DellFilter["motion"]): boolean {
  return selected === "Both" || motions.includes(selected);
}

/** Cleans human-entered investment bullets without stripping "investment"/"invested" terms. */
export function sanitizeInvestmentBullets(items: string[], max = 20): string[] {
  const cleaned = items.flatMap((raw) => {
    const tag = MANUAL_TAG.exec(raw)?.[1];
    const lines = parseAsks(investmentBulletText(raw)).map((line) => line.slice(0, 300));
    return lines.map((line) => (tag ? `[${tag}] ${line}` : line));
  });
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of cleaned) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
      if (out.length >= max) break;
    }
  }
  return out;
}

/** Excludes companies opted out of Recent investments without altering underlying facts or CRM data. */
export function visibleRecentInvestments(
  items: RecentDellInvestment[],
  hidden: readonly string[],
): RecentDellInvestment[] {
  if (!hidden.length) return items;
  const hiddenSet = new Set(hidden);
  return items.filter((item) => !hiddenSet.has(item.companyKey));
}

/** Toggles whether a company is included in Recent investments (included=true removes it from hidden). */
export function toggleRecentInvestment(
  hidden: readonly string[],
  companyKey: string,
  included: boolean,
): string[] {
  return included
    ? hidden.filter((key) => key !== companyKey)
    : [...new Set([...hidden, companyKey])];
}

/** Adds (or restores) a company in Recent investments without altering underlying CRM data. */
export function addRecentInvestment(
  added: readonly string[],
  hidden: readonly string[],
  companyKey: string,
  isAuto: boolean,
): { added: string[]; hidden: string[] } {
  return {
    added: isAuto ? [...added] : [...new Set([...added, companyKey])],
    hidden: hidden.filter((key) => key !== companyKey),
  };
}

/** Removes a manually added company or hides an auto-captured company from Recent investments. */
export function removeRecentInvestment(
  added: readonly string[],
  hidden: readonly string[],
  companyKey: string,
  isManual: boolean,
): { added: string[]; hidden: string[] } {
  const nextAdded = added.filter((key) => key !== companyKey);
  return {
    added: nextAdded,
    hidden: isManual ? [...hidden] : toggleRecentInvestment(hidden, companyKey, false),
  };
}

export function sanitizeHiddenCompanies(keys: readonly string[] | undefined): string[] {
  if (!keys) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keys) {
    const key = raw.trim().slice(0, 200);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= 200) break;
  }
  return out;
}

export const sanitizeAddedCompanies = sanitizeHiddenCompanies;

export function sanitizeCompanyNotes(notes: Record<string, string> | undefined): Record<string, string> {
  if (!notes) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(notes)) {
    const k = key.trim().slice(0, 200);
    const v = value.replace(/\s+/g, " ").trim().slice(0, 260);
    if (!k || !v) continue;
    out[k] = v;
    count += 1;
    if (count >= 100) break;
  }
  return out;
}