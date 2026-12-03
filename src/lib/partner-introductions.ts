import { personInText } from "./network-notes";
import { parseToIsoDate } from "./sheet-date";

export interface IntroductionPerson { name: string; email: string; urid?: string }
export interface IntroductionRecord { recordId: string; date: string; title: string; summary: string; portco: string; participants: string; sourceUrl: string; textRef: string }
export interface IntroductionReview { status?: string; partners?: string[]; contacts?: string[]; nextSteps?: Array<{ partner?: string; portco?: string; action?: string }> }
export interface IntroductionActivity { activityId: string; recordId: string; type: string; title: string; summary: string; portco: string; person: string; date: string; sourceUrl: string }
export interface PartnerIntroduction {
  company: string;
  firstIntroduced: string;
  people: string[];
  evidence: Array<{ id: string; date: string; title: string; url: string }>;
}

/** Only explicit partner tags or recorded partner-contact tags associate a review. */
export function reviewLinksPartner(review: IntroductionReview, name: string, contacts: IntroductionPerson[]): boolean {
  const key = name.toLowerCase();
  const emails = new Set(contacts.map((c) => c.email.trim().toLowerCase()).filter(Boolean));
  return !!review.partners?.some((p) => p.toLowerCase() === key)
    || !!review.nextSteps?.some((s) => s.partner?.toLowerCase() === key)
    || !!review.contacts?.some((email) => emails.has(email.trim().toLowerCase()));
}

const planned = /\b(will|should|could|would|plan(?:ned)? to|need to|to do|please|can you|pending|proposed|request(?:ed)?|not yet|haven.t|hasn.t)\b/i;
function introductionMade(text: string, type = ""): boolean {
  if (planned.test(text)) return false;
  return type.toLowerCase() === "intro" || /\b(introduced|intro(?:duction)? (?:made|sent|completed)|made (?:an? |the )?intro(?:duction)?)\b/i.test(text);
}

/** Read-only aggregation: plans/mentions are not introductions; dates stay unknown when absent. */
export function partnerIntroductions(input: {
  name: string; contacts: IntroductionPerson[]; companyNames: string[]; introRows: string[][];
  records: IntroductionRecord[]; reviews: Map<string, IntroductionReview>; activities: IntroductionActivity[];
}): PartnerIntroduction[] {
  const names = new Map(input.companyNames.map((name) => [name.trim().toLowerCase(), name]));
  const result = new Map<string, PartnerIntroduction>();
  const add = (company: string, date: string, people: IntroductionPerson[], id: string, title: string, url: string) => {
    const canonical = names.get(company.trim().toLowerCase());
    if (!canonical) return;
    const day = parseToIsoDate(date);
    const row = result.get(canonical) || { company: canonical, firstIntroduced: "", people: [], evidence: [] };
    if (day && (!row.firstIntroduced || day < row.firstIntroduced)) row.firstIntroduced = day;
    row.people = [...new Set([...row.people, ...people.map((p) => p.name || p.email).filter(Boolean)])].sort();
    if (!row.evidence.some((e) => e.id === id)) row.evidence.push({ id, date: day, title, url });
    result.set(canonical, row);
  };
  const h = (input.introRows[0] || []).map((s) => s.trim().toLowerCase());
  const cell = (row: string[], ...keys: string[]) => {
    const index = keys.map((key) => h.indexOf(key)).find((i) => i >= 0);
    return index === undefined ? "" : (row[index] || "").trim();
  };
  input.introRows.slice(1).forEach((row, index) => {
    const urid = cell(row, "contact urid");
    const email = cell(row, "contact email", "email", "engagement context").toLowerCase();
    const person = input.contacts.find((p) => urid ? p.urid === urid : !!email && p.email.toLowerCase() === email);
    const source = cell(row, "engagement source");
    // The engagement tab also holds event exposures: only direct intros or legacy intro rows qualify.
    if (!person || (source && !/\bdirect introduction\b/i.test(source))) return;
    add(cell(row, "portco name"), cell(row, "date"), [person], `intro:${index}`, "Recorded contact introduction", "");
  });
  const byRecord = new Map<string, IntroductionActivity[]>();
  for (const activity of input.activities) {
    const list = byRecord.get(activity.recordId) || [];
    list.push(activity); byRecord.set(activity.recordId, list);
  }
  for (const record of input.records) {
    const review = input.reviews.get(record.recordId);
    if (!review || review.status === "skipped" || !reviewLinksPartner(review, input.name, input.contacts)) continue;
    const tagged = input.contacts.filter((p) => review.contacts?.some((email) => email.toLowerCase() === p.email.toLowerCase())
      || personInText(p, record.participants));
    const url = record.sourceUrl || (record.textRef ? `https://drive.google.com/file/d/${record.textRef}/view` : "");
    const intros = (byRecord.get(record.recordId) || []).filter((a) => introductionMade(`${a.title} ${a.summary}`, a.type));
    for (const activity of intros) {
      const companies = (activity.portco || record.portco).split(/[,;\n]+/).filter(Boolean);
      // Multi-company notes need a company-specific activity; avoid a Cartesian-product guess.
      if (companies.length !== 1) continue;
      const people = input.contacts.filter((p) => personInText(p, activity.person));
      add(companies[0] || "", activity.date || record.date, people.length ? people : tagged,
        record.recordId, activity.title || record.title, activity.sourceUrl || url);
    }
    if (!intros.length && introductionMade(`${record.title} ${record.summary}`)) {
      const companies = record.portco.split(/[,;\n]+/).filter(Boolean);
      if (companies.length === 1) add(companies[0] || "", record.date, tagged, record.recordId, record.title, url);
    }
  }
  return [...result.values()].sort((a, b) => a.company.localeCompare(b.company));
}

export type ConnectionKind = "Mentioned" | "Planned introduction" | "Activity" | "Introduction recorded";
export interface PartnerConnection {
  company: string; firstConnected: string; lastConnected: string; people: string[]; degree: ConnectionKind;
  evidence: Array<{ id: string; date: string; title: string; url: string; kind: ConnectionKind }>;
}
const connectionRank: Record<ConnectionKind, number> = { Mentioned: 0, "Planned introduction": 1, Activity: 2, "Introduction recorded": 3 };
const companyKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Same reviewed-record membership for list counts, detail activity and connections. */
export function partnerRecords<T extends IntroductionRecord>(records: T[], reviews: Map<string, IntroductionReview>, name: string, contacts: IntroductionPerson[]): T[] {
  return records.filter((r) => {
    const review = reviews.get(r.recordId);
    return review && review.status !== "skipped" && reviewLinksPartner(review, name, contacts);
  });
}

/** Evidence index, not an inferred relationship score: mentions and plans never imply an introduction. */
export function partnerConnections(input: Parameters<typeof partnerIntroductions>[0]): PartnerConnection[] {
  const canonical = new Map<string, string>();
  for (const name of input.companyNames) {
    const key = companyKey(name);
    canonical.set(key, canonical.has(key) ? "" : name); // ambiguous normalized names stay unlinked
  }
  const result = new Map<string, PartnerConnection>();
  const add = (name: string, date: string, people: string[], id: string, title: string, url: string, kind: ConnectionKind) => {
    const company = canonical.get(companyKey(name));
    if (!company) return;
    const day = parseToIsoDate(date);
    const row = result.get(company) || { company, firstConnected: "", lastConnected: "", people: [], degree: kind, evidence: [] };
    if (day && (!row.firstConnected || day < row.firstConnected)) row.firstConnected = day;
    if (day && (!row.lastConnected || day > row.lastConnected)) row.lastConnected = day;
    row.people = [...new Set([...row.people, ...people])].sort();
    if (connectionRank[kind] > connectionRank[row.degree]) row.degree = kind;
    const existing = row.evidence.find((e) => e.id === id);
    if (!existing) row.evidence.push({ id, date: day, title, url, kind });
    else if (connectionRank[kind] > connectionRank[existing.kind]) existing.kind = kind;
    result.set(company, row);
  };
  // Reuse the deliberately strict confirmed-introduction calculation.
  for (const intro of partnerIntroductions(input)) {
    for (const e of intro.evidence) add(intro.company, e.date, intro.people, e.id, e.title, e.url, "Introduction recorded");
  }
  const mentions = (text: string) => {
    const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
    const hits = new Set<string>();
    for (let i = 0; i < words.length; i++) {
      let key = "";
      for (let j = i; j < Math.min(words.length, i + 6); j++) {
        key += words[j] || "";
        const name = canonical.get(key);
        if (name) hits.add(name);
      }
    }
    return hits;
  };
  for (const record of partnerRecords(input.records, input.reviews, input.name, input.contacts)) {
    const review = input.reviews.get(record.recordId);
    if (!review) continue;
    const people = input.contacts.filter((p) => review.contacts?.some((email) => email.toLowerCase() === p.email.toLowerCase()) || personInText(p, record.participants)).map((p) => p.name || p.email);
    const url = record.sourceUrl || (record.textRef ? `https://drive.google.com/file/d/${record.textRef}/view` : "");
    for (const company of mentions(`${record.title} ${record.summary}`)) add(company, record.date, people, record.recordId, record.title, url, "Mentioned");
    for (const company of record.portco.split(/[,;\n]+/).filter(Boolean)) add(company, record.date, people, record.recordId, record.title, url, "Mentioned");
    for (const step of review.nextSteps || []) {
      if (step.partner && step.partner.toLowerCase() !== input.name.toLowerCase()) continue;
      const kind: ConnectionKind = /\bintro(?:duce|duction)?\b/i.test(step.action || "") ? "Planned introduction" : "Activity";
      if (step.portco) add(step.portco, record.date, people, record.recordId, record.title, url, kind);
      else for (const company of mentions(step.action || "")) add(company, record.date, people, record.recordId, record.title, url, kind);
    }
    for (const a of input.activities.filter((a) => a.recordId === record.recordId)) {
      // Harvested follow-ups are plans, not completed introductions; the strict reader above handles proof.
      const isPlan = /follow.?up|next.?step|scheduled/i.test(a.type);
      const kind: ConnectionKind = isPlan ? (/\bintro(?:duce|duction)?\b/i.test(`${a.title} ${a.summary}`) ? "Planned introduction" : "Mentioned") : "Activity";
      const companies = a.portco.split(/[,;\n]+/).filter(Boolean);
      const specific = mentions(`${a.title} ${a.summary}`);
      for (const company of companies) {
        const name = canonical.get(companyKey(company));
        if (companies.length > 1 && (!name || !specific.has(name))) continue;
        // Follow-up dates are deadlines, not evidence of a later interaction.
        add(company, isPlan ? record.date : a.date || record.date, people, record.recordId, record.title, a.sourceUrl || url, kind);
      }
    }
  }
  return [...result.values()].sort((a, b) => a.company.localeCompare(b.company));
}