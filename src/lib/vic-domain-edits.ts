import { z } from "zod";
import { DOMAIN_CATEGORIES } from "./types";
import { PRIMARY_DOMAINS } from "./network-pyramid";

export const domainEditSchema = z.discriminatedUnion("entity", [
  z.object({ entity: z.literal("contact"), urid: z.string().trim().min(1), field: z.literal("primaryArea"), value: z.enum(PRIMARY_DOMAINS) }).strict(),
  z.object({ entity: z.literal("portco"), urid: z.string().trim().min(1), field: z.literal("focusArea"), value: z.enum(DOMAIN_CATEGORIES) }).strict(),
]);
export const domainSuggestionSchema = z.object({ edit: domainEditSchema, reason: z.string().trim().min(1).max(1500), confidence: z.enum(["supported", "needs_review"]) }).strict();
export const approvedDomainEditSchema = z.object({ edit: domainEditSchema, expected: z.string().max(2000) }).strict();
export const saveDomainEditsSchema = z.object({ operationId: z.string().uuid(), approved: z.literal(true), edits: z.array(approvedDomainEditSchema).min(1).max(100) }).strict();
export type DomainEdit = z.infer<typeof domainEditSchema>;
export type ApprovedDomainEdit = z.infer<typeof approvedDomainEditSchema>;
export type DomainSuggestion = z.infer<typeof domainSuggestionSchema>;
export interface DomainRecord { entity: "contact" | "portco"; urid: string; name: string; company: string; current: string; evidence: string; row: number; column: number }
export interface DomainProposal extends ApprovedDomainEdit { name: string; company: string; reason: string; confidence: DomainSuggestion["confidence"] }
export const domainEditKey = (edit: DomainEdit) => `${edit.entity}:${edit.urid}:${edit.field}`;

/** Never fall back to names, email, or fuzzy matches for a bulk write. */
export function resolveDomainEdit(records: DomainRecord[], request: ApprovedDomainEdit) {
  const matches = records.filter(r => r.entity === request.edit.entity && r.urid === request.edit.urid);
  if (matches.length !== 1) throw new Error("Record is missing or ambiguous; audit again before editing.");
  const record = matches[0];
  if (!record) throw new Error("Record not found.");
  if (record.current === request.edit.value) return { record, unchanged: true };
  if (record.current !== request.expected) throw new Error(`${record.name} changed since review; audit again before editing.`);
  if (record.column < 0) throw new Error("The classification column is missing; no changes were saved.");
  return { record, unchanged: false };
}

export const VIC_EDITING_CAPABILITIES = {
  readOnly: ["Audit classifications and list current values", "Search CRM, portfolio, events, campaigns and knowledge", "Research public sources and draft recommendations"],
  approvalRequired: ["Bulk contact primary domains and PortCo focus areas", "Contact profile edits and creation", "Relationship changes", "Duplicate merges", "Workstream creation and progress/status updates", "Event creation, edits and attendees", "Campaign creation, members and results", "Follow-up creation/completion and activity logging"],
  handoffOnly: ["Email drafts open in Outlook; V.I.C. never sends", "LinkedIn drafts; V.I.C. never posts"],
  unavailable: ["Code changes", "Roles or security permissions", "Unreviewed CRM writes", "Arbitrary fields without an implemented review/save tool"],
  domainTaxonomies: { contact: PRIMARY_DOMAINS, portco: DOMAIN_CATEGORIES },
};