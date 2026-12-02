/** Investment facts remain distinct: a financing round does not imply DTC participated. */
export const INVESTMENT_PHASES = ["Pre-Seed", "Seed", "SAFE", "Series A", "Series B", "Series C", "Series D", "Late Stage", "Exited"] as const;
export const INVESTMENT_DATE_FIELDS = ["Most Recent Round Date", "Original Investment Date", "Most Recent Investment Date"] as const;
export const ROUND_FINANCIAL_FIELDS = ["DTC Position @ Last Round Valuation ($k)", "Current Carrying/Book Value ($k)", "Total Invested Capital ($k)", "Post-Money Valuation ($k)", "Total Value ($k)"] as const;

export function investmentDate(raw: string): string {
  const v = raw.trim();
  if (!v) return "";
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
  if (!iso || !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error(`Invalid investment date: ${v}`);
  return iso;
}
export function investmentYear(raw: string): string {
  return raw ? investmentDate(raw).slice(0, 4) : "";
}
export function matchesInvestmentFilters(fields: Record<string, string>, phase: string, roundYear: string, originalYear: string): boolean {
  return (!phase || fields["Company Stage"] === phase) &&
    (!roundYear || investmentYear(fields["Most Recent Round Date"] || "") === roundYear) &&
    (!originalYear || investmentYear(fields["Original Investment Date"] || "") === originalYear);
}
export function roundFieldsFromSource(headers: string[], row: string[]): Record<string, string> {
  const get = (name: string) => row[headers.findIndex(h => h.trim().toLowerCase() === name.toLowerCase())]?.trim() || "";
  const number = (name: string) => {
    const v = get(name).replace(/[$,%\s]/g, "");
    if (v && !Number.isFinite(Number(v))) throw new Error(`Invalid financial value for ${name}`);
    return v;
  };
  const invested = number("Total DTC Invested ($k)");
  const ownership = number("Ownership % FD");
  return {
    "Most Recent Round Date": investmentDate(get("MR Round Date")),
    "DTC Investment ($M)": invested ? String(Number(invested) / 1000) : "",
    "DTC Ownership": ownership ? String(Number(ownership) / 100) : "",
    ...Object.fromEntries(ROUND_FINANCIAL_FIELDS.map(f => [f, number(f)])),
  };
}
/** Only fills gaps; never fabricates DTC dates or overwrites human-entered facts. */
export function missingInvestmentFields(current: Record<string, string>, source: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(source).filter(([field, value]) => value && !current[field]?.trim()));
}