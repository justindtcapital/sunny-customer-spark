import { companyDomainMap, normalizeDomain, type DomainOwner } from "./company-domains";
import { applyProfileOverrides, isExitedStage } from "./portco-list-view";

export interface SignalCompany extends DomainOwner {
  urid?: string;
  asanaFields?: Record<string, string>;
  profileOverrides?: Record<string, string>;
}

/** Exit status lives in PortCo Profiles, not the base company directory. */
export function signalCompaniesWithProfiles<T extends SignalCompany>(companies: T[], profiles: { urid: string; company: string; fields: Record<string, string> }[]): T[] {
  const byId = new Map(profiles.filter((p) => p.urid).map((p) => [p.urid, p]));
  const byName = new Map(profiles.map((p) => [signalCompanyKey(p.company), p]));
  return companies.map((company) => {
    const profile = (company.urid ? byId.get(company.urid) : undefined) ?? byName.get(signalCompanyKey(company.name));
    return profile ? { ...company, asanaFields: { ...company.asanaFields, ...profile.fields } } : company;
  });
}

export const signalCompanyKey = (name: string) => name.trim().toLowerCase();

export function isExitedSignalCompany(company: SignalCompany): boolean {
  const fields = applyProfileOverrides(company.asanaFields, company.profileOverrides) ?? {};
  return Object.entries(fields).some(([key, value]) =>
    ["company stage", "dtc priority"].includes(key.trim().toLowerCase()) && isExitedStage(value));
}

export function activeSignalCompanies<T extends SignalCompany>(companies: T[]): T[] {
  return companies.filter((company) => !isExitedSignalCompany(company));
}

/** A name, URL slug, guessed domain or AI summary alone never proves identity. */
export function confirmsSignalCompany(company: DomainOwner, evidence: { url: string; linkedDomains?: string[] }): boolean {
  const domains = companyDomainMap(company);
  if (!domains.size) return false;
  const source = normalizeDomain(evidence.url);
  if (source && domains.has(source)) return true;
  return (evidence.linkedDomains ?? []).some((domain) => {
    const normalized = normalizeDomain(domain);
    return normalized !== null && domains.has(normalized);
  });
}