/**
 * Pure helpers that give V.I.C. the people already tied to what you're actioning
 * (people tagged on the action/note, Dell stakeholders, and PortCo/partner contacts), and resolve
 * "Travis", "their CEO" or "the Dell stakeholders" against them before searching
 * the whole directory. Proposes only — nothing is added without confirmation.
 */
import { companyMatches, resolvePersonQuery, titleMatchesRole, type ActionPersonQuery, type DirectoryPerson, type ResolvedPersonQuery } from "./action-people";
import { splitStakeholders } from "./workstream-stakeholders";
import { personNameKey } from "./contact-identity";
import { isDellContact } from "./dell-contacts";
import { isSharedEmailDomain, normalizeDomain } from "./company-domains";
import { teamMemberFor } from "./user-ownership";
import { scoreContactSearch } from "./contact-search";

export type ContextRole = "Tagged on action" | "Tagged on note" | "Dell stakeholder" | "PortCo contact" | "Company contact";
export interface ContextPerson extends DirectoryPerson { why: ContextRole }
export interface ActionPersonSeed { name?: string; email?: string; company?: string }
export interface ContextPeopleOptions {
  company?: string;
  companies?: string[];
  /** Optional canonical PortCo names so PortCo vs partner/company labels stay accurate. */
  portcoNames?: string[];
  /** Verified website/alias domains per company name (exact registrable domains only). */
  companyDomains?: Map<string, string[]>;
  stakeholders?: string;
  taggedPeople?: ActionPersonSeed[];
  notePeople?: ActionPersonSeed[];
}

const isDellCompany = (company: string) => isDellContact({ company, email: "", contactType: "" });
const isDellPerson = (p: DirectoryPerson) => isDellContact({ company: p.company, email: p.email, contactType: "" });
const pkey = (p: DirectoryPerson) => (p.email || p.name).toLowerCase();
const isTeammate = (p: { name?: string; email?: string }) => Boolean(teamMemberFor(p.email) || teamMemberFor(p.name));

const ACTION_SENTENCE = /^(follow[- ]?up|send|book|email|call|reach|share|schedule|check|update|review|prepare|submit|explore|engage|keep|intro|connect)\b/i;

/** Split tagged/note people seeds, handling "Name <email>" and comma/semicolon lists. */
export function splitSeedPeople(seeds: ActionPersonSeed[] = []): Array<{ name: string; email: string; company: string }> {
  const out: Array<{ name: string; email: string; company: string }> = [];
  for (const s of seeds) {
    const email = (s.email || "").trim().toLowerCase();
    const company = (s.company || "").trim();
    const raw = (s.name || "").trim();
    if (email) {
      out.push({ name: raw, email, company });
      continue;
    }
    if (!raw) continue;
    for (const part of raw.split(/[;,\n]+/).map((x) => x.trim()).filter(Boolean)) {
      const angle = part.match(/^(.*?)\s*<([^>\s]+@[^>\s]+)>$/);
      if (angle) {
        out.push({ name: (angle[1] || "").trim(), email: (angle[2] || "").trim().toLowerCase(), company });
      } else if (part.includes("@") && !/\s/.test(part)) {
        out.push({ name: "", email: part.toLowerCase(), company });
      } else {
        const words = part.split(/\s+/).filter(Boolean);
        if (words.length > 5 || ACTION_SENTENCE.test(part)) continue;
        out.push({ name: part, email: "", company });
      }
    }
  }
  return out;
}

function personEmails(email: string): string[] {
  return (email || "").split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes("@"));
}

function contactMatchesCompany(p: DirectoryPerson, company: string, domains?: string[]): boolean {
  if (companyMatches(p.company, company)) return true;
  if (!domains?.length) return false;
  return personEmails(p.email).some((e) => {
    const d = normalizeDomain(e);
    return !!d && !isSharedEmailDomain(d) && domains.includes(d);
  });
}

/** People on this action/note/workstream/company: tagged people first, then note contacts, Dell stakeholders, and PortCo/company contacts. */
export function contextPeople(dir: DirectoryPerson[], opts: ContextPeopleOptions): ContextPerson[] {
  const byName = new Map<string, DirectoryPerson[]>();
  const byEmail = new Map<string, DirectoryPerson[]>();
  for (const p of dir) {
    const k = personNameKey(p.name);
    if (k.includes(" ")) byName.set(k, [...(byName.get(k) || []), p]);
    for (const e of personEmails(p.email)) byEmail.set(e, [...(byEmail.get(e) || []), p]);
  }
  const out: ContextPerson[] = [];
  const seen = new Set<string>();
  const seenNames = new Set<string>();
  const push = (p: DirectoryPerson, why: ContextRole) => {
    const k = pkey(p);
    const nk = personNameKey(p.name);
    if (!k || seen.has(k)) return;
    if (!p.email && nk.includes(" ") && seenNames.has(nk)) return;
    seen.add(k);
    if (nk.includes(" ")) seenNames.add(nk);
    out.push({ ...p, why });
  };
  const allCompanies = [...new Set([opts.company || "", ...(opts.companies || [])].map((c) => c.trim()).filter(Boolean))];
  const matchSeed = (seed: { name: string; email: string; company: string }, preferDell = false): DirectoryPerson | undefined => {
    const found = seed.email
      ? byEmail.get(seed.email.toLowerCase()) || []
      : personNameKey(seed.name).includes(" ")
        ? byName.get(personNameKey(seed.name)) || []
        : [];
    const unique = [...new Map(found.map((p) => [pkey(p), p])).values()];
    if (unique.length === 1) return unique[0];
    if (unique.length > 1) {
      if (preferDell) {
        const dell = unique.filter(isDellPerson);
        if (dell.length === 1) return dell[0];
      }
      const hints = [seed.company, ...allCompanies].filter(Boolean);
      if (hints.length) {
        const byCo = unique.filter((p) => hints.some((h) => contactMatchesCompany(p, h, opts.companyDomains?.get(h.toLowerCase()))));
        if (byCo.length === 1) return byCo[0];
      }
    }
    return undefined;
  };

  const addSeeds = (seeds: ActionPersonSeed[] | undefined, why: ContextRole) => {
    for (const s of splitSeedPeople(seeds)) {
      if (isTeammate(s)) continue;
      const hit = matchSeed(s);
      if (hit && isTeammate(hit)) continue;
      if (!hit && !s.email) {
        const tokens = norm(s.name).split(" ").filter(Boolean);
        if (tokens.length === 1 && out.some((p) => norm(p.name).split(" ")[0] === tokens[0])) continue;
      }
      push(hit || { name: s.name || s.email, email: s.email, company: s.company, title: "", where: "Network" }, why);
    }
  };

  addSeeds(opts.taggedPeople, "Tagged on action");
  addSeeds(opts.notePeople, "Tagged on note");

  for (const name of splitStakeholders(opts.stakeholders || "")) {
    const seed = name.includes("@") ? { name: "", email: name.toLowerCase(), company: "Dell" } : { name, email: "", company: "Dell" };
    const pick = matchSeed(seed, true);
    // Unlinked/ambiguous names stay name-only so V.I.C. still knows who they are, without guessing an email.
    push(pick || { name, email: "", company: "Dell", title: "", where: "Network" }, "Dell stakeholder");
  }

  const portcoSet = opts.portcoNames?.length ? new Set(opts.portcoNames.map((n) => norm(n))) : null;
  for (const company of allCompanies) {
    if (isDellCompany(company)) continue;
    const domains = opts.companyDomains?.get(company.toLowerCase());
    const role: ContextRole = !portcoSet || portcoSet.has(norm(company)) || company === opts.company ? "PortCo contact" : "Company contact";
    dir.filter((p) => !isTeammate(p) && contactMatchesCompany(p, company, domains)).forEach((p) => push(p, role));
  }
  return out;
}

/** Resolve explicitly tagged people on the action to concrete recipients with emails (never guessing ambiguous names). */
export function resolveTaggedRecipients(
  taggedPeople: ActionPersonSeed[] | undefined,
  dir: DirectoryPerson[],
  context: ContextPerson[],
): Array<{ name: string; email: string }> {
  const out: Array<{ name: string; email: string }> = [];
  const seen = new Set<string>();
  const add = (name: string, email: string) => {
    const e = email.trim().toLowerCase();
    if (!e || seen.has(e) || isTeammate({ name, email: e })) return;
    seen.add(e);
    out.push({ name: name.trim() || e, email: e });
  };
  for (const s of splitSeedPeople(taggedPeople)) {
    if (isTeammate(s)) continue;
    if (s.email) {
      const inCtx = context.find((p) => personEmails(p.email).includes(s.email)) || dir.find((p) => personEmails(p.email).includes(s.email));
      add(inCtx?.name || s.name, inCtx ? (personEmails(inCtx.email)[0] || s.email) : s.email);
      continue;
    }
    const tokens = norm(s.name).split(" ").filter(Boolean);
    if (!tokens.length) continue;
    const ctxHits = context.filter((p) => {
      if (!p.email) return false;
      const n = norm(p.name).split(" ");
      return tokens.every((t) => n.includes(t));
    });
    if (ctxHits.length === 1 && ctxHits[0]) {
      add(ctxHits[0].name, personEmails(ctxHits[0].email)[0] || ctxHits[0].email);
      continue;
    }
    if (tokens.length >= 2) {
      const nk = personNameKey(s.name);
      const dirHits = dir.filter((p) => !!p.email && personNameKey(p.name) === nk);
      const uniqueEmails = [...new Set(dirHits.map((p) => personEmails(p.email)[0] || p.email.toLowerCase()))];
      if (uniqueEmails.length === 1 && dirHits[0] && uniqueEmails[0]) {
        add(dirHits[0].name, uniqueEmails[0]);
      }
    }
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const k = (p: DirectoryPerson) => p.email || p.name;
const strip = (p: ContextPerson): DirectoryPerson => ({ name: p.name, email: p.email, company: p.company, title: p.title, where: p.where });
const isDirectRole = (why: ContextRole) => why === "Tagged on action" || why === "Tagged on note" || why === "Dell stakeholder";
const GROUP_PHRASE = /\b(them|they|everyone|everybody|all of them|the group|the team|the folks|those folks|the people|attendees|participants)\b/i;

/** Resolve one description against the workstream's people first, then the whole directory. */
export function resolveInContext(q: ActionPersonQuery, dir: DirectoryPerson[], context: ContextPerson[], focusCompany?: string): ResolvedPersonQuery {
  if (!context.length) return resolvePersonQuery(q, dir);
  const phrase = q.phrase || q.name || [q.role, q.company].filter(Boolean).join(" at ");
  const done = (hits: ContextPerson[], many: string, all = false): ResolvedPersonQuery => {
    const c = hits.slice(0, 12).map(strip);
    return { phrase, candidates: c, preselected: all || c.length === 1 ? c.map(k) : [], note: c.length === 1 || all ? "" : many };
  };
  if (q.name?.trim()) {
    const tokens = norm(q.name).split(" ").filter(Boolean);
    let hits = context.filter((p) => { const n = norm(p.name).split(" "); return tokens.every((t) => n.includes(t)); });
    if (!hits.length && tokens.every((t) => t.length >= 3)) {
      // Shared name aliases handle dictation such as Catherine → Katherine;
      // match names only, not a coincidental company/email substring.
      hits = context.filter((p) => scoreContactSearch({ name: p.name, company: "", email: "" }, q.name || "") >= 80);
    }
    const company = q.company || focusCompany;
    if (company && hits.length) {
      const byCo = hits.filter((p) => companyMatches(p.company, company) || (p.why === "Dell stakeholder" && isDellCompany(company)));
      if (byCo.length) hits = byCo;
    }
    if (hits.length > 1) {
      const direct = hits.filter((p) => isDirectRole(p.why));
      if (direct.length === 1) hits = direct;
    }
    if (hits.length) return done(hits, "Several people on this workstream match — pick one.");
    return resolvePersonQuery(q, dir);
  }
  const stakeholders = context.filter((p) => p.why === "Dell stakeholder");
  if (/stakeholder/i.test(phrase) && stakeholders.length) return done(stakeholders, "", true);
  if (q.company?.trim()) {
    const company = q.company;
    const role = q.role;
    const dellAsk = isDellCompany(company);
    let hits = context.filter((p) => dellAsk ? p.why === "Dell stakeholder" : companyMatches(p.company, company));
    if (role?.trim()) hits = hits.filter((p) => titleMatchesRole(p.title, role));
    if (hits.length) {
      if (q.count && hits.length === q.count) return done(hits, "", true);
      return done(hits, `Pick who${q.role ? ` (${q.role})` : ""} at ${q.company} on this action.`);
    }
  }
  if (q.role?.trim()) {
    const role = q.role;
    const byRole = context.filter((p) => titleMatchesRole(p.title, role));
    if (byRole.length) return done(byRole, `Several people on this action match ${q.role} — pick one.`);
  }
  if (GROUP_PHRASE.test(phrase)) {
    const tagged = context.filter((p) => p.why === "Tagged on action");
    if (tagged.length) return done(tagged, "", true);
    const noted = context.filter((p) => p.why === "Tagged on note");
    if (noted.length) return done(noted, "", true);
    if (context.length <= 4) return done(context, "", true);
    return done(context, "Pick who on this action to include.");
  }
  return resolvePersonQuery(q, dir);
}

/** Drop person proposals that only point at recipients already confirmed in To. */
export function filterUnconfirmedPeople(
  resolved: ResolvedPersonQuery[],
  currentTo: Array<{ name: string; email: string }>,
): ResolvedPersonQuery[] {
  const emails = new Set(currentTo.map((t) => t.email.trim().toLowerCase()).filter(Boolean));
  const names = new Set(currentTo.map((t) => personNameKey(t.name)).filter((n) => n.includes(" ")));
  const inTo = (p: DirectoryPerson) =>
    (!!p.email && personEmails(p.email).some((e) => emails.has(e))) ||
    (personNameKey(p.name).includes(" ") && names.has(personNameKey(p.name)));
  return resolved.filter((q) => {
    if (!q.candidates.length) return true;
    if (q.preselected.length && q.preselected.length === q.candidates.length && q.candidates.every(inTo)) return false;
    if (q.candidates.length === 1 && q.candidates[0] && inTo(q.candidates[0])) return false;
    return true;
  });
}
