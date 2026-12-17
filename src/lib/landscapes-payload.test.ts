import { describe, expect, it } from "vitest";
import {
  buildLandscapesPreviewRows,
  buildLandscapesSyncPayload,
  isLandscapesRelevantProfileField,
  slugifyLandscapesCompany,
  type LandscapesProfileInput,
} from "./landscapes-payload";

describe("landscapes-payload", () => {
  it("generates stable Landscapes-compatible slugs", () => {
    expect(slugifyLandscapesCompany("VAST Data")).toBe("vast-data");
    expect(slugifyLandscapesCompany("Endor Labs")).toBe("endor-labs");
    expect(slugifyLandscapesCompany("Domino Data Lab")).toBe("domino-data-lab");
    expect(slugifyLandscapesCompany("Tag-N-Trac")).toBe("tag-n-trac");
    expect(slugifyLandscapesCompany("Maven AGI")).toBe("maven-agi");
  });

  it("prefers approved PortCo List summaries over CRM descriptions and marks exited companies inactive", () => {
    const companies = [
      {
        id: "1",
        urid: "urid-vast",
        name: "VAST Data",
        website: "vastdata.com",
        tagline: "Approved AI data platform one-liner.",
        description: "Longer VAST description.",
        location: "New York, NY",
        sector: "AI Infrastructure",
        domain: "Cloud" as const,
        asanaFields: { "DTC Priority": "1 - Needle Mover", "DTC Ownership": "8.4%" },
      },
      {
        id: "2",
        urid: "urid-netskope",
        name: "Netskope",
        website: "https://netskope.com",
        description: "Cloud security",
        location: "Santa Clara, CA",
        sector: "Security",
        domain: "Security" as const,
      },
      {
        id: "3",
        urid: "urid-exotec",
        name: "Exotec",
        website: "https://exotec.com",
        description: "Warehouse robotics",
        location: "Lille, France",
        sector: "Logistics",
        domain: "Logistics" as const,
      },
    ];

    const profiles: LandscapesProfileInput[] = [
      { urid: "urid-netskope", company: "Netskope", fields: { "Company Stage": "Exited" } },
      { urid: "urid-vast", company: "VAST Data", fields: { "DTC Priority": "1 - Needle Mover", "DTC Investment ($M)": "25" } },
    ];

    const rows = buildLandscapesPreviewRows(companies, profiles);
    expect(rows.map((r) => r.name)).toEqual(["Exotec", "Netskope", "VAST Data"]);

    const vast = rows.find((r) => r.name === "VAST Data");
    expect(vast?.summary).toBe("Approved AI data platform one-liner.");
    expect(vast?.description).toBe("Longer VAST description.");
    expect(vast?.summary_source).toBe("crm");
    expect(vast?.website).toBe("https://vastdata.com");
    expect(vast?.is_active).toBe(true);
    expect(vast?.priority).toBe("1 - Needle Mover");

    const netskope = rows.find((r) => r.name === "Netskope");
    expect(netskope?.is_active).toBe(false);
    expect(netskope?.priority).toBeNull();

    const exotec = rows.find((r) => r.name === "Exotec");
    expect(exotec?.domain).toBe("Supply Chain");
    expect(exotec?.summary).toBeNull();
    expect(exotec?.summary_source).toBe("none");
    expect(exotec?.is_active).toBe(true);
    expect(exotec?.priority).toBeNull();
  });

  it("allows only priority as an internal value and strips all other internal and preview-only fields", () => {
    const rows = buildLandscapesPreviewRows(
      [
        {
          id: "1",
          urid: "urid-sentra",
          name: "Sentra",
          website: "https://sentra.io",
          description: "Data security posture management.",
          location: "Tel Aviv",
          sector: "Security",
          domain: "Security" as const,
          asanaFields: {
            "DTC Priority": "3 - Back-Burner",
            "DTC Investment ($M)": "15",
            "DTC Ownership": "12%",
            "Lead Investor": "Standard",
          },
          profileOverrides: { "Sales Momentum": "Confidential internal note" },
        },
      ],
      [{ urid: "urid-sentra", company: "Sentra", fields: { "DTC Priority": "2 - Nurture", "DTC Ownership": "14%" } }],
    );

    const payload = buildLandscapesSyncPayload(rows, "2026-11-30T19:00:00.000Z");
    expect(payload.active_count).toBe(1);
    expect(payload.exited_count).toBe(0);
    expect(payload.companies).toHaveLength(1);

    const exported = payload.companies[0]!;
    expect(Object.keys(exported).sort()).toEqual([
      "crm_urid",
      "description",
      "domain",
      "focus_area",
      "hq",
      "is_active",
      "name",
      "priority",
      "signals",
      "slug",
      "summary",
      "website",
    ]);
    expect(exported.priority).toBe("2 - Nurture");
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("Confidential internal note");
    expect(serialized).not.toContain("12%");
    expect(serialized).not.toContain("14%");
    expect(serialized).not.toContain("Standard");
    expect(serialized).not.toContain("Lead Investor");
    expect(serialized).not.toContain("DTC Investment");
    expect(serialized).not.toContain("summary_source");
  });

  it("flags only exit-relevant profile fields for background sync", () => {
    expect(isLandscapesRelevantProfileField("DTC Priority")).toBe(true);
    expect(isLandscapesRelevantProfileField("Company Stage")).toBe(true);
    expect(isLandscapesRelevantProfileField("Sales Momentum")).toBe(false);
    expect(isLandscapesRelevantProfileField("Dell OCTO Status")).toBe(false);
  });
});