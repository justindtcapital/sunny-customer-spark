import { z } from "zod";
import { stageOf, type DellMotion, type DellRow } from "./dell-leverage";
import { portCoKey } from "./portco-canonical";
import type { PortfolioCompany } from "./types";

export interface FinancialCompany { key: string; name: string; motion: DellMotion }
/** Visibility is per company and motion; hiding revenue never changes eligibility or amounts. */
export const financialRowKey = (companyKey: string, motion: string) => `${companyKey}:${motion}`;
export function visibleFinancialCompanies(companies: FinancialCompany[], hidden: readonly string[]): FinancialCompany[] {
  return companies.filter((company) => !hidden.includes(financialRowKey(company.key, company.motion)));
}
export function toggleFinancialCompany(hidden: readonly string[], company: FinancialCompany, selected: boolean): string[] {
  const key = financialRowKey(company.key, company.motion);
  return selected ? hidden.filter((value) => value !== key) : [...new Set([...hidden, key])];
}
export function parseHiddenFinancialCompanies(value: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((key): key is string => typeof key === "string"))] : [];
  } catch { return []; }
}
export interface CompanyRevenue { companyKey: string; motion: DellMotion; year: number; revenue: number | null }
export type RevenueTrend = "up" | "down" | null;
export interface CompanyTrendNote { companyKey: string; motion: DellMotion; year: number; trend: RevenueTrend; comment: string }

/** Existing in either motion qualifies, independently of workstream-display filters. */
export function financialCompanies(rows: DellRow[], companies: Pick<PortfolioCompany, "name" | "urid" | "asanaFields" | "profileOverrides">[]): FinancialCompany[] {
  const byName = new Map(companies.map((c) => [portCoKey(c.name), c]));
  const eligible = new Map<string, FinancialCompany>();
  const add = (name: string, motion: DellMotion) => {
    const canonical = byName.get(portCoKey(name));
    const key = canonical?.urid || portCoKey(name);
    if (key) eligible.set(`${key}:${motion}`, { key, name: canonical?.name || name.trim(), motion });
  };
  for (const row of rows) if (row.stage === "Existing") add(row.company, row.motion);
  for (const company of companies) {
    const fields = { ...company.asanaFields, ...company.profileOverrides };
    const existing = (value: string | undefined) => (value || "").split(",").some((v) => stageOf(v) === "Existing");
    if (existing(fields["Sell-In Status"])) add(company.name, "Sell-In");
    if (existing(fields["Sell With Dell Status"] || fields["Sell With Dell - Maturity"])) add(company.name, "Sell-With");
  }
  return [...eligible.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function revenueYears(now = new Date()): { previous: number; current: number } {
  const current = now.getUTCFullYear();
  return { previous: current - 1, current };
}

export const RevenueEntrySchema = z.object({
  companyKey: z.string().trim().min(1).max(200),
  motion: z.enum(["Sell-In", "Sell-With"]),
  year: z.number().int().min(2000).max(2100),
  revenue: z.number().finite().min(0).max(9_999_999_999_999_999).nullable(),
});

export const RevenueNoteSchema = z.object({
  companyKey: z.string().trim().min(1).max(200),
  motion: z.enum(["Sell-In", "Sell-With"]),
  year: z.number().int().min(2000).max(2100),
  trend: z.enum(["up", "down"]).nullable(),
  comment: z.string().trim().max(300).optional(),
});

const SUFFIX_MULTIPLIER: Record<string, number> = { k: 1_000, m: 1_000_000, b: 1_000_000_000 };

export function parseRevenue(value: string): number | null {
  if (!value.trim()) return null;
  const normalized = value.replace(/[$,\s]/g, "");
  const match = /^(\d+(?:\.\d{1,3})?)([kmb])?$/i.exec(normalized);
  if (!match) throw new Error("Enter a positive dollar amount (e.g. 450K, 1.2M, or 125000).");
  const [, digits, suffix] = match;
  if (!suffix && digits && /\.\d{3}$/.test(digits)) throw new Error("Enter a positive revenue amount with up to two decimal places.");
  const mult = suffix ? (SUFFIX_MULTIPLIER[suffix.toLowerCase()] ?? 1) : 1;
  const result = Math.round(Number(digits) * mult * 100) / 100;
  if (!Number.isFinite(result) || result > 9_999_999_999_999_999) throw new Error("Revenue amount is too large.");
  return result;
}

const trimDecimals = (n: number, decimals: number) => n.toFixed(decimals).replace(/\.?0+$/, "");

export function formatCompactRevenue(value: number | null): string {
  if (value === null) return "";
  if (value === 0) return "$0";
  if (value >= 1_000_000_000) return `$${trimDecimals(value / 1_000_000_000, 2)}B`;
  if (value >= 1_000_000) return `$${trimDecimals(value / 1_000_000, 2)}M`;
  if (value >= 1_000) return `$${trimDecimals(value / 1_000, 1)}K`;
  return `$${Number.isInteger(value) ? value.toLocaleString("en-US") : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatExactRevenue(value: number | null): string {
  if (value === null) return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

/** Lossless compact string for tight edit inputs so unchanged numbers round-trip identically. */
export function formatEditableRevenue(value: number | null): string {
  if (value === null) return "";
  if (value >= 1_000_000_000 && value % 10_000_000 === 0) return `${trimDecimals(value / 1_000_000_000, 2)}B`;
  if (value >= 1_000_000 && value % 10_000 === 0) return `${trimDecimals(value / 1_000_000, 2)}M`;
  if (value >= 1_000 && value % 100 === 0) return `${trimDecimals(value / 1_000, 1)}K`;
  return String(value);
}