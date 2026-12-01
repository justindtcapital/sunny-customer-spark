import { describe, expect, it } from "vitest";
import { buildLandscapesEventContacts, landscapesEventContactsSchema } from "./landscapes-event-contacts";

const urid = "123e4567-e89b-42d3-a456-426614174000";
const companies = [{ urid, name: "VAST Data" }];
const contacts = [
  { id: "legacy-1", urid: "person-1", company: " vast data ", name: "Ada Lovelace", title: "Vice President of Logistics", email: "ada@example.com", phone: "+1-555-0199", linkedinUrl: "https://www.linkedin.com/in/ada", internalNotes: "private" },
  { id: "legacy-2", company: "Other Company", name: "Grace Hopper", title: "CTO", email: "grace@example.com", phone: "" },
];

describe("Landscapes event contacts", () => {
  it("filters by exact company UUID and exports only the requested fields", () => {
    expect(buildLandscapesEventContacts(contacts, companies, { company_urids: [urid] })).toEqual([{
      crm_id: "person-1", company: "vast-data", company_name: "VAST Data", name: "Ada Lovelace",
      title: "Vice President of Logistics", email: "ada@example.com", phone: "+1-555-0199",
      linkedin_url: "https://www.linkedin.com/in/ada", is_active: true,
    }]);
  });
  it.each(["ADA", "logistics", "ada@", "VAST DATA"])("searches name, title, email, or company: %s", (query) => {
    expect(buildLandscapesEventContacts(contacts, companies, { query }).map((c) => c.crm_id)).toEqual(["person-1"]);
  });
  it("intersects query and company filters", () => {
    expect(buildLandscapesEventContacts(contacts, companies, { company_urids: [urid], query: "Grace" })).toEqual([]);
  });
  it("does not broaden unknown company UUIDs or ambiguous company names", () => {
    expect(buildLandscapesEventContacts(contacts, companies, { company_urids: ["missing"] })).toEqual([]);
    expect(buildLandscapesEventContacts(contacts, [...companies, { urid: "another", name: "VAST Data" }], { company_urids: [urid] })).toEqual([]);
  });
  it("allows empty filters and preserves legacy IDs and unlinked company names", () => {
    const result = buildLandscapesEventContacts(contacts, companies, { company_urids: [], event_urid: null, campaign_id: null });
    expect(result).toHaveLength(2);
    expect(result[1]).toMatchObject({ crm_id: "legacy-2", company: "Other Company", linkedin_url: "" });
  });
  it("validates nullable context IDs, UUID arrays and bounded search input", () => {
    expect(landscapesEventContactsSchema.safeParse({ event_urid: null, campaign_id: "campaign-1", company_urids: [urid], query: "Ada" }).success).toBe(true);
    for (const invalid of [{ company_urids: ["not-a-uuid"] }, { query: "x".repeat(501) }, { event_urid: 1 }, { extra: true }]) {
      expect(landscapesEventContactsSchema.safeParse(invalid).success).toBe(false);
    }
  });
});