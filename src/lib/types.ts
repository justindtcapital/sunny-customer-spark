// Ordered strongest → weakest. "Council" is the top tier (inner circle):
// auto-assigned at a very high activity score, or set manually and locked.
export type Temperature = "Council" | "Hot" | "Warm" | "Cold";

// How a contact came to engage with a portfolio company.
export type EngagementSource =
  | "direct introduction"
  | "event exposure"
  | "evangelized during network call"
  | "activity interaction";

export const ENGAGEMENT_SOURCES: EngagementSource[] = [
  "direct introduction",
  "event exposure",
  "evangelized during network call",
  "activity interaction",
];

export interface PortCoEngagement {
  portco: string;
  date: string;
  /** All applicable sources for this (contact, portco) pair. */
  sources: EngagementSource[];
}

/** A company-level event exposure row from the PortCo Event Exposure tab. */
export interface PortCoExposure {
  company: string;
  event: string;
  date: string;
  format: string;
  source: string;
  loggedDate: string;
}

// Canonical origin of a Contact or Target record. Attribution is by the ENGINE
// or entry-point that produced the record: discovery surfaced via Sumble's
// technographic search → "Sumble"; via Apollo people/attribute search → "Apollo";
// the Customer Discovery feature → "Customer Discovery"; CSV/paste-into-targets
// imports → "CSV Import"; everything else (manual add, smart paste) → "Manual
// Entry". Legacy rows with no recorded source backfill to "Manual Entry".
export type RecordSource =
  | "Sumble"
  | "Apollo"
  | "Customer Discovery"
  | "CSV Import"
  | "Event"
  | "Manual Entry";

export const RECORD_SOURCES: RecordSource[] = [
  "Sumble",
  "Apollo",
  "Customer Discovery",
  "CSV Import",
  "Event",
  "Manual Entry",
];

// Normalize any free-text / legacy source string to a canonical RecordSource.
// Used when reading sheets (older rows hold free text like "Customer Discovery —
// Acme" or "Network Finder — Splunk") and to backfill blanks to "Manual Entry".
export function normalizeSource(raw?: string): RecordSource {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return "Manual Entry";
  if (s.includes("customer discovery")) return "Customer Discovery";
  if (s.includes("sumble") || s.includes("network finder") || s.includes("network search"))
    return "Sumble";
  if (s.includes("apollo")) return "Apollo";
  // Event lists (conference attendee rosters etc.) — checked before the CSV
  // branch so "Event list CSV" still attributes to the event entry point.
  if (s.includes("event")) return "Event";
  if (s.includes("csv") || s.includes("import") || s.includes("paste") || s.includes("bulk"))
    return "CSV Import";
  if (s.includes("manual")) return "Manual Entry";
  return "Manual Entry";
}

// Profile fields that can be edited across many contacts at once.
export type BulkEditField =
  | "status"
  | "location"
  | "sector"
  | "prime"
  | "title"
  | "company"
  | "contactType"
  | "areasOfInterest"
  | "primaryArea"
  | "source";

// Who a person is — the four primary types. A saved value overrides the automatic guess.
export type ContactType = "PortCo" | "Dell" | "Partner" | "Network";
export const CONTACT_TYPES: ContactType[] = ["PortCo", "Dell", "Partner", "Network"];

// A logged outreach email (from the "Email Activity" tab), surfaced on the
// Event and PortCo detail views.
export interface EmailActivityRecord {
  contactEmail: string;
  timestamp: string;
  subject: string;
  type: string; // PortCo | Event | General
  linkedPortco: string;
  linkedEvent: string;
}

export type InteractionType =
  | "call"
  | "email"
  | "meeting"
  | "intro"
  | "event"
  | "note"
  | "follow-up";

export interface Interaction {
  id: string;
  date: string;
  type: InteractionType;
  summary: string;
  isFollowUp?: boolean;
  followUpComplete?: boolean;
  followUpDue?: string;
  /** Provenance of a synced row: "asana:<gid>" (Asana activity) or
   *  "gmail-<id>" (BD/GTM alias email). Absent for manual entries. */
  sourceRef?: string;
  /** DTC teammate who owned the underlying BD/GTM activity (synced Notes). */
  owner?: string;
}

/** An interaction synced from Asana (BD/GTM activity) is a read-only mirror. */
export function isAsanaSourced(i: Pick<Interaction, "sourceRef">): boolean {
  return !!i.sourceRef && i.sourceRef.startsWith("asana:");
}

/** An interaction synced from a BD/GTM Gmail alias is a read-only mirror. */
export function isGmailSourced(i: Pick<Interaction, "sourceRef">): boolean {
  const r = i.sourceRef || "";
  return r.startsWith("gmail-") || r.startsWith("gmail:");
}

/** Any externally-synced interaction (Asana or Gmail) — read-only, not user-editable. */
export function isExternallySourced(i: Pick<Interaction, "sourceRef">): boolean {
  return isAsanaSourced(i) || isGmailSourced(i);
}

/** Build the Asana task permalink from an "asana:<gid>" source ref ("" if n/a). */
export function asanaTaskUrl(sourceRef?: string): string {
  if (!sourceRef || !sourceRef.startsWith("asana:")) return "";
  const gid = sourceRef.slice("asana:".length).trim();
  return gid ? `https://app.asana.com/0/0/${gid}` : "";
}

/** Build the Gmail message permalink from a "gmail-<id>" / "gmail:<id>" ref ("" if n/a).
 *  Mirrors the permalink shape produced in gmail.server.ts. */
export function gmailMessageUrl(sourceRef?: string): string {
  if (!sourceRef) return "";
  let id = "";
  if (sourceRef.startsWith("gmail-")) id = sourceRef.slice("gmail-".length).trim();
  else if (sourceRef.startsWith("gmail:")) id = sourceRef.slice("gmail:".length).trim();
  return id ? `https://mail.google.com/mail/u/0/#all/${id}` : "";
}

/** Provenance badge (label + permalink) for a synced interaction, or null when it's
 *  a manual entry. Lets the trail label + link each row by where it came from. */
export function interactionSource(
  i: Pick<Interaction, "sourceRef">,
): { label: string; url: string } | null {
  if (isAsanaSourced(i)) return { label: "Asana", url: asanaTaskUrl(i.sourceRef) };
  if (isGmailSourced(i)) return { label: "Gmail", url: gmailMessageUrl(i.sourceRef) };
  return null;
}

const INTERACTION_TYPES: readonly InteractionType[] = [
  "call",
  "email",
  "meeting",
  "intro",
  "event",
  "note",
  "follow-up",
];

/** Coerce a free-text / sheet / LLM value into a valid InteractionType.
 *  Unknown or empty values fall back to "note". */
export function normalizeInteractionType(raw: string | undefined | null): InteractionType {
  const v = (raw || "").trim().toLowerCase();
  if (!v) return "note";
  if ((INTERACTION_TYPES as readonly string[]).includes(v)) return v as InteractionType;
  if (v === "phone") return "call";
  if (v === "mail" || v === "e-mail") return "email";
  if (v === "introduction" || v === "portfolio intro") return "intro";
  if (v === "followup" || v === "follow up") return "follow-up";
  return "note";
}

export interface Contact {
  id: string;
  /** Stable surrogate primary key (UUID) from the Contacts "urid" column. Identity
   *  is decoupled from email/name so edits and row reorders can't orphan/renumber. */
  urid?: string;
  name: string;
  title: string;
  company: string;
  email: string;
  phone: string;
  address: string;
  prime: string;
  sector: string;
  areasOfInterest: string[];
  /** Single approved primary area (Security / AI & Data / Logistics / Other); blank = derived. */
  primaryArea?: string;
  temperature: Temperature;
  /** Read-time: kind === "PortCo" (PortCo people aren't rated). Never saved. */
  portco?: boolean;
  /** Read-time type: manual Contact Type, else guessed from company/email. Never saved by the guess. */
  kind?: ContactType;
  /** Read-time: a Prospecting-flagged row shown in Network as the Prospect tier. Never saved. */
  prospect?: boolean;
  /** Prospecting profile key (opens the prospect profile). */
  prospectKey?: string;
  portCoIntros: string[];
  /** Portfolio engagements with their source category (richer than portCoIntros). */
  portCoEngagements?: PortCoEngagement[];
  eventsAttended: string[];
  eventsInvited: string[];
  interactions: Interaction[];
  lastContact?: string;
  /** Date the contact was added (from the Contacts "Date Added" column). */
  dateAdded?: string;
  /** Manual type override: PortCo / Dell / Partner / Network (blank = automatic). */
  contactType?: string;
  followUpPending?: boolean;
  location?: string;
  linkedinUrl?: string;
  apolloEnriched?: boolean;
  apolloEnrichedDate?: string;
  /** Per-field data source ("user" = human-edited, "apollo" = enrichment). */
  fieldProvenance?: Record<string, "user" | "apollo">;
  /** Automatic activity score (0–100) derived from interactions/events/intros. */
  activityScore?: number;
  /** True when the rating was set by hand and should not be auto-updated. */
  ratingLocked?: boolean;
  /** Canonical origin of this contact (from the Contacts "Source" column). */
  source?: RecordSource;
  /** V2: supporting "why surfaced" reasoning (Sumble technographic context). */
  sourceContext?: string;
  /** Campaign this person came in under (persists from Targeting on promote). */
  campaign?: string;
  /** Event roster this person came from (persists from Targeting on promote). */
  campaignEvent?: string;
  /** Portfolio companies the sourcing campaign was run for. */
  portcoTags?: string[];
  /** Company tech stack from Sumble — JSON (v1) or legacy comma-separated names. */
  techStack?: string;
}

export interface ContactFilters {
  search: string;
  /** Multi-select categorical filters: empty array = no filter; values OR together. */
  sector: string[];
  temperature: string[];
  prime: string[];
  areaOfInterest: string[];
  /** Canonical source filter (empty = no filter). */
  source: string[];
  /** Seniority level derived from title (empty = no filter). */
  seniority: string[];
  /** Department derived from title (empty = no filter). */
  department: string[];
  /** Title contains (free text). */
  title: string;
  /** Geography / city (empty = no filter). */
  location: string[];
  followUpOnly: boolean;
  /**
   * When "mine", only show contacts attributed to the signed-in user via
   * BD/GTM activity ownership. "everyone" is the full book.
   */
  ownershipScope: "mine" | "everyone";
  /** Which date the range filters on: when the contact was added, or last activity. */
  dateField: "added" | "activity";
  /** Inclusive lower bound (YYYY-MM-DD); "" = no bound. */
  dateFrom: string;
  /** Inclusive upper bound (YYYY-MM-DD); "" = no bound. */
  dateTo: string;
}

export type PipelineStage = "Prospecting" | "Researching" | "Outreach Sent" | "Ready to Promote";

export interface OutreachAttempt {
  id: string;
  date: string;
  method: string;
  summary: string;
  /** Portfolio companies mentioned during this touch. */
  portcos?: string[];
}

// A saved AI "how to connect" recommendation for a target (persisted + reloaded).
export interface ConnectionPlan {
  approach?: string;
  channel?: string;
  steps?: string[];
  talkingPoints?: string[];
  opener?: string;
  /** ISO timestamp when last saved. */
  savedAt?: string;
}

// Stable key for joining a target to its persisted outreach / strategy rows.
// Prefers email; falls back to "name|company". Case-insensitive. Both the read
// path (buildTargets) and the write path (log/save) must use this same key.
export function targetKeyOf(t: { email?: string; name?: string; company?: string }): string {
  const email = (t.email || "").trim().toLowerCase();
  if (email) return email;
  return `${(t.name || "").trim().toLowerCase()}|${(t.company || "").trim().toLowerCase()}`;
}

export interface TargetLead {
  id: string;
  /** Stable surrogate primary key (UUID) from the Targets "URID" column. Joins to
   *  outreach/strategy use this so editing email/name/company can't detach them. */
  urid?: string;
  name: string;
  title: string;
  company: string;
  linkedinUrl: string;
  email: string;
  phone: string;
  location: string;
  sector: string;
  stage: PipelineStage;
  /** Where the lead came from (e.g. "Customer Discovery — Acme", "Network Finder — Kubernetes"). */
  originSource: string;
  /** Why this lead was surfaced (e.g. "Uses Salesforce", "Hiring security engineers"). */
  reasonSurfaced?: string;
  /** Manual type override on the same Contacts row (PortCo / Dell / Partner / Network). */
  contactType?: string;
  /** Why this list exists — free text from the Targets "Campaign" column. */
  campaign?: string;
  /** Event this lead came from (Targets "Event" column; set when source = Event). */
  event?: string;
  /** Linked events (shared CRM "Events" tab, plus the legacy Event cell as Invited). */
  eventsAttended?: string[];
  eventsInvited?: string[];
  /** Portfolio companies this lead is tagged to (Targets "PortCo Tags" column). */
  portcoTags?: string[];
  /** Date the lead was added to the pipeline (from the Targets "Date Added" column). */
  dateAdded?: string;
  /** Pending follow-up flag (Targets "Follow Up Flag" column). */
  followUp?: boolean;
  /** Follow-up due date (YYYY-MM-DD); "" = flagged with no date. */
  followUpDue?: string;
  /** Contact Prime (Targets "Prime" column) — carries into the CRM on promote. */
  prime?: string;
  outreach: OutreachAttempt[];
  notes: string;
  /** Latest saved AI connection plan (persisted to the Target Strategy tab). */
  connectionPlan?: ConnectionPlan;
}

export interface TargetingFilters {
  search: string;
  stage: string;
  /** Sector focus — multi-select (empty = no filter). */
  sector: string[];
  city: string;
  origin: string;
  /** Campaign the target came in under — multi-select (empty = no filter). */
  campaign: string[];
  /** Only targets with a pending follow-up flag. */
  followUpOnly: boolean;
  /** Event the target roster came from — multi-select (empty = no filter). */
  event: string[];
  /** Title contains (free text). */
  title: string;
  /** Seniority levels derived from title (empty = no filter). */
  seniority: string[];
  /** Departments derived from title (empty = no filter). */
  department: string[];
  /** Date-added range (YYYY-MM-DD); "" = no bound. */
  dateFrom: string;
  dateTo: string;
}

export interface PortfolioEmployee {
  id: string;
  name: string;
  title: string;
  email: string;
  linkedinUrl: string;
}

export interface PortfolioEvent {
  id: string;
  date: string;
  name: string;
  type: "conference" | "dinner" | "webinar" | "meeting";
  status?: "completed" | "planned";
  eventRole?: "hosted" | "sponsored";
  /** Asana task IDs this event-list entry already represents. */
  sourceGids?: string[];
  /** Recorded attendee count, when the Event Tracker has one. */
  attendees?: number;
}

export interface PortfolioIntro {
  id: string;
  date: string;
  targetName: string;
  targetCompany: string;
  introducedBy: string;
  outcome: string;
}

export type PortfolioDomain =
  | "Security"
  | "AI"
  | "Data"
  | "Cloud"
  | "Logistics"
  | "Supply Chain"
  | "Silicon";

export const portfolioDomains: PortfolioDomain[] = [
  "Security",
  "AI",
  "Data",
  "Cloud",
  "Logistics",
  "Supply Chain",
  "Silicon",
];

/** Domain categories shared by PortCos and Signals. Logistics folds into
 *  Supply Chain so every PortCo domain lands in one of these. */
export const DOMAIN_CATEGORIES = ["Data", "AI", "Cloud", "Security", "Supply Chain", "Silicon"] as const;

/** Collapse a PortCo domain or inferred segment into a shared domain category ("Other" when none). */
export function domainCategory(segment: string): string {
  if (segment === "Logistics") return "Supply Chain";
  return (DOMAIN_CATEGORIES as readonly string[]).includes(segment) ? segment : "Other";
}

export interface PortfolioCompany {
  id: string;
  /** Stable surrogate primary key (UUID) from the Portfolio Companies "URID" column. */
  urid?: string;
  name: string;
  sector: string;
  domain: PortfolioDomain;
  website: string;
  linkedinUrl: string;
  location: string;
  /** Long description ("Long Description" column); human-authored. */
  description: string;
  /** One-line tagline ("Short Tagline" column); human-authored. */
  tagline?: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  employees: PortfolioEmployee[];
  events: PortfolioEvent[];
  introductions: PortfolioIntro[];
  /** Event-exposure tags from completed portco events (PortCo Event Exposure tab). */
  exposures?: PortCoExposure[];
  asanaFields?: Record<string, string>;
  /** Verified extra email domains (sheet "Domain Aliases"); used to link Key People. */
  domainAliases?: string[];
  /** Suggested domains a teammate dismissed (sheet "Dismissed Domains"). */
  dismissedDomains?: string[];
  /** Team-edited investment profile values that override Asana fields. */
  profileOverrides?: Record<string, string>;
}

export interface PortfolioFilters {
  search: string;
  /** Focus Area(s) from the sheet — multi-select (empty = no filter). */
  sector: string[];
  /** Mapped PortfolioDomain — multi-select (empty = no filter). */
  domain: string[];
  /** Multi-select cities (empty = no city filter). Canonical labels via location-utils. */
  city: string[];
  /** Asana DTC Priority — multi-select (empty = no filter). */
  dtcPriority: string[];
  /** Asana Company Stage — multi-select (empty = no filter). */
  companyStage: string[];
  /** Asana Lead Investor — multi-select (empty = no filter). */
  leadInvestor: string[];
}

// Asana-sourced event surfaced across Network/PortCo/Events views.
export type EventFormat = "in-person" | "virtual" | "hybrid";
export type EventLead = "DTC" | "PortCo" | "Partner" | "External" | "Other";

export interface AsanaEvent {
  createdAt?: string;
  owner?: string;
  gid: string;
  name: string;
  date: string; // YYYY-MM-DD
  status: "completed" | "planned";
  portcos: string[];
  role?: "hosted" | "sponsored";
  type: "conference" | "dinner" | "webinar" | "meeting";
  /** Who is leading the event (from Asana "Event Lead" field). */
  lead?: string;
  /** In-person / virtual / hybrid (from Asana). */
  format?: EventFormat;
  /** Sectors (Asana "Industry" multi-select). E.g. ["AI", "Security"]. */
  sectors: string[];
  /** Total headcount from an Asana number field (Attendees / Headcount / RSVPs), if present. */
  attendeeCount?: number;
}

/** A BD or GTM activity mirrored onto the BD / GTM sheet tabs, matched to a
 *  Contact and/or PortCo for display on those detail records. */
export interface AsanaActivity {
  gid: string;
  /** Which Activity Tracking project this came from. */
  track: "BD" | "GTM";
  name: string;
  /** Activity date (due_on/due_at, or a date custom field). YYYY-MM-DD. */
  date?: string;
  completed: boolean;
  /** Section/stage or a status custom field. */
  status?: string;
  /** Internal owner — task assignee or an owner custom field. */
  owner?: string;
  /** Activity type/category custom field, when present. */
  type?: string;
  /** Company/account/portco the activity references (custom field or task name). */
  company?: string;
  /** Person/contact the activity references (custom field), when present. */
  person?: string;
  /** Task notes/description (trimmed). */
  notes?: string;
  /** Permalink to the task in Asana. */
  url?: string;
}
