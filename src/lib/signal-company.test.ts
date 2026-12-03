import { describe, expect, it } from "vitest";
import { activeSignalCompanies, confirmsSignalCompany, isExitedSignalCompany, signalCompaniesWithProfiles, type SignalCompany } from "./signal-company";

describe("Signals company eligibility", () => {
  it("reads exits from the separate Profiles store by URID or exact-name fallback", () => {
    const merged = signalCompaniesWithProfiles<SignalCompany>([
      { name: "Mirantis", urid: "mirantis-id" }, { name: "Netskope" }, { name: "Savant" },
    ], [
      { company: "Old Mirantis Name", urid: "mirantis-id", fields: { "Company Stage": "Exited" } },
      { company: "Netskope", urid: "", fields: { "DTC Priority": "Exited" } },
    ]);
    expect(activeSignalCompanies(merged).map((c) => c.name)).toEqual(["Savant"]);
    expect(merged[0]?.asanaFields).toEqual({ "Company Stage": "Exited" });
  });
  it("attaches the complete saved investment profile without discarding company fields", () => {
    const [company] = signalCompaniesWithProfiles([
      { name: "Skan", urid: "skan-id", asanaFields: { "Archived Field": "kept" } },
    ], [
      {
        company: "Skan",
        urid: "skan-id",
        fields: {
          "DTC Priority": "1 - Needle Mover",
          "DTC Investment": "41.0",
          "DTC Ownership": "0.102",
          "Company Stage": "Series C",
          "Most Recent Round Date": "2026-05-01",
        },
      },
    ]);
    expect(company?.asanaFields).toEqual({
      "Archived Field": "kept",
      "DTC Priority": "1 - Needle Mover",
      "DTC Investment": "41.0",
      "DTC Ownership": "0.102",
      "Company Stage": "Series C",
      "Most Recent Round Date": "2026-05-01",
    });
  });
  it("excludes exited Netskope and Mirantis from the search universe", () => {
    expect(activeSignalCompanies<SignalCompany>([
      { name: "Netskope", asanaFields: { "Company Stage": "Exited" } },
      { name: "Mirantis", asanaFields: { "DTC Priority": "Exited" } },
      { name: "Savant", asanaFields: { "Company Stage": "Series A" } },
    ]).map((c) => c.name)).toEqual(["Savant"]);
  });
  it("honors edited exit status over the older profile value", () => {
    expect(isExitedSignalCompany({ name: "Netskope", asanaFields: { "Company Stage": "Series C" }, profileOverrides: { "Company Stage": "Exited" } })).toBe(true);
  });
});

describe("Signals confirmed company identity", () => {
  const savant = { name: "Savant", website: "https://savantlabs.io", domainAliases: ["savant.ai"] };
  it("rejects Savant Wealth Management despite the shared Savant name", () => {
    expect(confirmsSignalCompany(savant, { url: "https://savantwealth.com/news/savant-acquisition", linkedDomains: ["savantwealth.com"] })).toBe(false);
    expect(confirmsSignalCompany(savant, { url: "https://news.example.com/savant-wealth-management" })).toBe(false);
  });
  it("confirms the PortCo's actual website or a verified alias, including subdomains", () => {
    expect(confirmsSignalCompany(savant, { url: "https://www.savantlabs.io/blog/launch" })).toBe(true);
    expect(confirmsSignalCompany(savant, { url: "https://blog.savant.ai/launch" })).toBe(true);
  });
  it("accepts third-party reporting only with an actual link to the verified company domain", () => {
    expect(confirmsSignalCompany(savant, { url: "https://news.example.com/launch", linkedDomains: ["savantlabs.io"] })).toBe(true);
    expect(confirmsSignalCompany(savant, { url: "https://news.example.com/savant-launch" })).toBe(false);
  });
  it("rejects lookalike domains and companies without a verifiable domain", () => {
    expect(confirmsSignalCompany(savant, { url: "https://savantlabs.io.evil.example/launch" })).toBe(false);
    expect(confirmsSignalCompany({ name: "Savant" }, { url: "https://savant.com/news" })).toBe(false);
  });
});