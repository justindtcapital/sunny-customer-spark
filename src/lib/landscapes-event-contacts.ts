import { z } from "zod";
import type { Contact, PortfolioCompany } from "./types";
import { slugifyLandscapesCompany } from "./landscapes-payload";

export const landscapesEventContactsSchema = z.object({
  event_urid: z.string().trim().min(1).max(200).nullable().optional(),
  campaign_id: z.string().trim().min(1).max(200).nullable().optional(),
  company_urids: z.array(z.string().uuid()).max(500).optional(),
  query: z.string().trim().max(500).optional(),
}).strict();

type ContactInput = Pick<Contact, "id" | "urid" | "company" | "name" | "title" | "email" | "phone" | "linkedinUrl">;
type CompanyInput = Pick<PortfolioCompany, "urid" | "name">;

/** Read-only export: context IDs are accepted, while company/query define filtering. */
export function buildLandscapesEventContacts(
  contacts: ContactInput[],
  companies: CompanyInput[],
  filters: z.infer<typeof landscapesEventContactsSchema>,
) {
  const key = (value: string) => value.trim().toLowerCase();
  const selected = new Set((filters.company_urids ?? []).map(key));
  const query = key(filters.query ?? "");
  const byName = new Map<string, CompanyInput[]>();
  for (const company of companies) {
    const name = key(company.name);
    if (!name) continue;
    byName.set(name, [...(byName.get(name) ?? []), company]);
  }

  return contacts.flatMap((contact) => {
    const matches = byName.get(key(contact.company)) ?? [];
    // Ambiguous names never resolve to an arbitrary company UUID.
    const company = matches.length === 1 ? matches[0] : undefined;
    if (selected.size && (!company?.urid || !selected.has(key(company.urid)))) return [];
    const companyName = company?.name ?? contact.company;
    if (query && ![contact.name, contact.title, contact.email, contact.company, companyName]
      .some((value) => key(value).includes(query))) return [];

    return [{
      crm_id: contact.urid?.trim() || contact.id,
      company: company ? slugifyLandscapesCompany(company.name) : contact.company,
      company_name: companyName,
      name: contact.name,
      title: contact.title,
      email: contact.email,
      phone: contact.phone,
      linkedin_url: contact.linkedinUrl ?? "",
      is_active: true,
    }];
  });
}