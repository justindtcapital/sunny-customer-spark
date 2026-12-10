// Knowledge harvester — pulls the four tracking aliases (bd-tracking@,
// gtm-tracking@, workstreams@, news@dt-capital.net) from the connected Gmail
// inbox and new files from the shared "Venture Pulse KB" Drive, extracts
// knowledge with Gemini, and saves everything permanently to the knowledge tabs.
//
// Bounded per run (thread/file caps) and idempotent (dedupe by source id), so
// the cron route can call it every 15 minutes safely.

import { searchGmailRaw, type GmailMessage } from "./gmail.server";
import { fetchSheetTab } from "./sheets.server";
import { readWorkstreams as fetchPortcoWorkstreams } from "./portco-store.server";
import { getInternalConfig } from "./gmail.server";
import { isInternalEmail, isNoiseEmail } from "@/lib/email-noise";
import {
  ensureKnowledgeTabs,
  extractKnowledge,
  getHarvestState,
  setHarvestState,
  listKnowledgeRecords,
  listSuggestedContacts,
  recordIdFor,
  saveHarvestedActivities,
  saveKnowledgeRecords,
  saveSuggestedContacts,
  saveWorkstreamLinks,
  type HarvestedActivity,
  type KnowledgeRecord,
  type RecordSourceType,
  type SuggestedContact,
  type WorkstreamLink,
} from "./knowledge.server";
import { sha256Hex } from "./sha256";
import { formatIntroducedTo } from "@/lib/portdev-touches";

const TRACKS: Array<{ track: string; sourceType: RecordSourceType; env: string; fallback?: string }> = [
  { track: "BD", sourceType: "gmail-bd", env: "GMAIL_BD_ALIAS" },
  { track: "GTM", sourceType: "gmail-gtm", env: "GMAIL_GTM_ALIAS" },
  { track: "Workstream", sourceType: "gmail-workstreams", env: "GMAIL_WORKSTREAMS_ALIAS" },
  { track: "News", sourceType: "gmail-news", env: "GMAIL_NEWS_ALIAS" },
  // Network management conversations (NWK@ Group delivers into the shared mailbox).
  { track: "Network", sourceType: "gmail-network", env: "GMAIL_NWK_ALIAS", fallback: "nwk@dt-capital.net" },
];

function aliasesFor(env: string, fallback = ""): string[] {
  return (process.env[env] || fallback)
    .split(/[;,]/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@"));
}

export interface HarvestResult {
  ok: boolean;
  threadsSeen: number;
  recordsAdded: number;
  activitiesAdded: number;
  linksAdded: number;
  contactsSuggested: number;
  granolaNotesAdded: number;
  granolaRemaining?: number;
  granolaCopiedToDrive: number;
  driveNotesAdded?: number;
  recordingsFiled?: number;
  errors: string[];
}

/** All email addresses already known in Contacts + Targets (lowercased). */
async function knownEmails(): Promise<Set<string>> {
  const out = new Set<string>();
  const emailRe = /[\w.+-]+@[\w-]+\.[\w.]+/g;
  for (const tab of ["Contacts", "Targets"]) {
    try {
      const rows = await fetchSheetTab(tab);
      for (const row of rows) {
        for (const cell of row) {
          const matches = cell.toLowerCase().match(emailRe);
          if (matches) for (const m of matches) out.add(m);
        }
      }
    } catch {
      /* tab missing — ignore */
    }
  }
  return out;
}

/** Portfolio company names + workstream names per company (match candidates). */
export async function matchCandidates(): Promise<{ names: string[]; workstreams: Record<string, string[]>; gidByName: Map<string, string> }> {
  const names = new Set<string>();
  const workstreams: Record<string, string[]> = {};
  const gidByName = new Map<string, string>();
  try {
    const ws = await fetchPortcoWorkstreams();
    for (const w of ws) {
      if (w.company) names.add(w.company);
      if (w.company && w.name) {
        (workstreams[w.company] ||= []).push(w.name);
        gidByName.set(`${w.company}::${w.name}`.toLowerCase(), w.gid);
      }
    }
  } catch (e) {
    console.error("[knowledge-harvest] workstream candidates failed:", e);
  }
  // Also pull company names from the Portfolio tab (workstreams may be empty).
  try {
    const rows = await fetchSheetTab("Portfolio Companies");
    for (const row of rows.slice(1)) {
      const name = (row[0] || "").trim();
      if (name && !/^(name|company)$/i.test(name)) names.add(name);
    }
  } catch {
    /* ignore */
  }
  return { names: [...names], workstreams, gidByName };
}

function threadText(messages: GmailMessage[]): string {
  return messages
    .sort((a, b) => a.date - b.date)
    .map((m) => `From: ${m.fromName} <${m.fromEmail}>\nDate: ${m.dateLabel}\nSubject: ${m.subject}\n\n${m.body}`)
    .join("\n\n---\n\n")
    .slice(0, 16000);
}

/** External people on a thread (for participants + suggested contacts). */
function externalPeople(messages: GmailMessage[]): Array<{ name: string; email: string }> {
  const internal = getInternalConfig();
  const seen = new Map<string, string>();
  for (const m of messages) {
    const all = [
      { name: m.fromName, email: m.fromEmail },
      ...m.toPeople.map((p) => ({ name: p.name, email: p.email })),
      ...m.ccPeople.map((p) => ({ name: p.name, email: p.email })),
    ];
    for (const p of all) {
      const email = (p.email || "").toLowerCase();
      if (!email || seen.has(email)) continue;
      if (isInternalEmail(email, internal) || isNoiseEmail(email)) continue;
      seen.set(email, p.name || "");
    }
  }
  return [...seen.entries()].map(([email, name]) => ({ name, email }));
}

/**
 * Granola is pulled ONLY when includeGranola is true (the manual "Import from
 * Granola" button) so notes can be cleaned up in Granola first. The scheduled
 * cron never passes it.
 */
export async function runKnowledgeHarvest(
  opts: { maxThreadsPerTrack?: number; maxGranolaNotes?: number; includeGranola?: boolean; includeGmail?: boolean; includeDrive?: boolean; importedBy?: string; granolaAccess?: import("./granola.server").GranolaAccess } = {},
): Promise<HarvestResult> {
  const maxPerTrack = Math.max(1, Math.min(50, opts.maxThreadsPerTrack ?? 15));
  const result: HarvestResult = {
    ok: true, threadsSeen: 0, recordsAdded: 0, activitiesAdded: 0,
    linksAdded: 0, contactsSuggested: 0, granolaNotesAdded: 0, granolaCopiedToDrive: 0, errors: [],
  };

  await ensureKnowledgeTabs();
  const existing = new Set((await listKnowledgeRecords(true)).map((r) => `${r.sourceType}:${r.sourceId}`));
  const known = await knownEmails();
  const suggested = new Set((await listSuggestedContacts()).map((c) => c.email));
  const candidates = await matchCandidates();

  const newRecords: KnowledgeRecord[] = [];
  const newActivities: HarvestedActivity[] = [];
  const newLinks: WorkstreamLink[] = [];
  const newContacts: SuggestedContact[] = [];
  const now = new Date().toISOString();
  let granolaCursor: { key: string; value: string } | undefined;
  /** Original author per record (email sender, Granola owner) — stamped on ingest. */
  const authors = new Map<string, string>();
  const internalCfg = getInternalConfig();

  for (const { track, sourceType, env, fallback } of opts.includeGmail === false ? [] : TRACKS) {
    const aliases = aliasesFor(env, fallback);
    if (aliases.length === 0) continue;


    // Incremental window: since last harvest of this track (default 30d back).
    const last = await getHarvestState(`gmail:${track}`);
    const after = last
      ? last
      : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, "/");
    const aliasTerms = aliases.flatMap((a) => [`from:${a}`, `to:${a}`, `cc:${a}`, `deliveredto:${a}`]).join(" OR ");
    const q = `(${aliasTerms}) after:${after}`;

    // Read the shared mailbox (shane@) via delegated access when configured;
    // otherwise the connected inbox.
    const res = await searchGmailRaw(q, maxPerTrack * 4, process.env.GMAIL_KB_MAILBOX);
    if (!res.ok) {
      result.errors.push(`${track}: ${res.error || "gmail search failed"}`);
      continue;
    }

    // Group into threads.
    const byThread = new Map<string, GmailMessage[]>();
    for (const m of res.messages) {
      const key = m.threadId || m.id;
      (byThread.get(key) ?? byThread.set(key, []).get(key)!).push(m);
    }

    let processed = 0;
    for (const [threadId, messages] of byThread) {
      if (processed >= maxPerTrack) break;
      result.threadsSeen++;
      if (existing.has(`${sourceType}:${threadId}`)) continue;
      processed++;

      const newest = [...messages].sort((a, b) => b.date - a.date)[0]!;
      const text = threadText(messages);
      const extraction = await extractKnowledge(text, newest.subject, candidates.names, candidates.workstreams);

      const people = externalPeople(messages);
      const participants = people.map((p) => (p.name ? `${p.name} <${p.email}>` : p.email)).join("; ").slice(0, 900);
      const recordId = recordIdFor(sourceType, threadId);
      // Sender = the team member who sent/forwarded it to the alias (earliest internal From).
      const byDate = [...messages].sort((a, b) => a.date - b.date);
      const fromMsg = byDate.find((m) => m.fromEmail && isInternalEmail(m.fromEmail, internalCfg)) || byDate[0];
      const sender = fromMsg?.fromEmail ? [fromMsg.fromName, `<${fromMsg.fromEmail.toLowerCase()}>`].filter(Boolean).join(" ") : "";
      if (sender) authors.set(recordId, sender);

      newRecords.push({
        recordId,
        sourceType,
        sourceId: threadId,
        date: newest.dateLabel || now.slice(0, 10),
        title: newest.subject || "(no subject)",
        portco: extraction.portco,
        participants,
        summary: extraction.summary,
        extractedJson: JSON.stringify(extraction).slice(0, 45000),
        textHash: sha256Hex(text),
        textRef: "",
        sourceUrl: newest.permalink,
        createdAt: now,
      });

      // Activities (news is knowledge-only, not activity).
      if (track !== "News") {
        extraction.activities.forEach((a, i) => {
          newActivities.push({
            activityId: sha256Hex(`${recordId}:${a.type}:${i}`).slice(0, 24),
            recordId,
            date: newest.dateLabel || now.slice(0, 10),
            track,
            type: a.type,
            title: a.title || newest.subject,
            portco: extraction.portco,
            person: a.person,
            introducedTo: formatIntroducedTo(a.introducedTo),
            owner: sender,
            summary: a.summary,
            sourceUrl: newest.permalink,
            createdAt: now,
          });
        });
      }

      // Workstream link — for workstreams@ mail, or any item Gemini matched.
      if (extraction.workstreamName && (track === "Workstream" || extraction.portco)) {
        const gid = candidates.gidByName.get(`${extraction.portco}::${extraction.workstreamName}`.toLowerCase()) || "";
        const status: WorkstreamLink["status"] = gid
          ? extraction.workstreamConfidence === "high" ? "matched" : "suggested"
          : "create-new";
        newLinks.push({
          linkId: recordId,
          recordId,
          portco: extraction.portco,
          workstreamGid: gid,
          workstreamName: extraction.workstreamName,
          confidence: extraction.workstreamConfidence,
          status,
          createdAt: now,
          reviewedAt: "",
        });
      }

      // Suggested contacts — external people not already known or suggested.
      for (const p of people) {
        if (known.has(p.email) || suggested.has(p.email)) continue;
        suggested.add(p.email);
        newContacts.push({
          suggestionId: sha256Hex(p.email).slice(0, 24),
          name: p.name,
          email: p.email,
          company: extraction.people.find((x) => x.email === p.email)?.company || "",
          domain: p.email.split("@")[1] || "",
          portco: extraction.portco,
          firstSeen: `${newest.subject} (${newest.dateLabel})`.slice(0, 200),
          recordId,
          status: "pending",
          createdAt: now,
          reviewedAt: "",
        });
      }
    }

    // Overlap by 2 days (existing threads are skipped) so late or capped threads aren't lost.
    await setHarvestState(`gmail:${track}`, new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "/"));
  }

  // Granola meeting notes (read-only source) — manual sync only.
  if (!opts.includeGranola) {
    await saveKnowledgeRecords(newRecords);
  } else try {
    const { harvestGranola, verifyGranolaImports } = await import("./granola.server");
    const internal = getInternalConfig();
    const g = await harvestGranola({
      candidates, known, suggested, maxNotes: opts.maxGranolaNotes ?? 25, access: opts.granolaAccess,
      isExternal: (e) => !isInternalEmail(e, internal) && !isNoiseEmail(e),
    });
    granolaCursor = g.cursor;
    newRecords.push(...g.records);
    newActivities.push(...g.activities);
    for (const a of g.activities) if (a.owner && !authors.has(a.recordId)) authors.set(a.recordId, a.owner);
    newLinks.push(...g.links);
    newContacts.push(...g.contacts);
    result.errors.push(...g.errors);
    result.granolaNotesAdded = g.records.length;
    result.granolaRemaining = g.remaining;
    result.granolaCopiedToDrive = g.copiedToDrive;
    await saveKnowledgeRecords(newRecords);
    if (g.records.length) await verifyGranolaImports({ noteIds: g.records.map((r) => r.sourceId), access: opts.granolaAccess });
  } catch (e) {
    result.errors.push(`Granola: ${(e as Error).message}`);
    await saveKnowledgeRecords(newRecords);
  }
  // Stamp the original author (sender / Granola owner), else whoever triggered the import.
  for (const r of newRecords) {
    const who = authors.get(r.recordId) || (r.sourceType === "granola" ? "" : opts.importedBy) || "";
    if (who && !(await getHarvestState(`importedBy:${r.recordId}`))) await setHarvestState(`importedBy:${r.recordId}`, who);
    if (r.sourceType === "granola" && opts.importedBy) await setHarvestState(`importedVia:${r.recordId}`, opts.importedBy);
  }
  await saveHarvestedActivities(newActivities);
  await saveWorkstreamLinks(newLinks);
  await saveSuggestedContacts(newContacts);
  if (granolaCursor && !result.errors.length) await setHarvestState(granolaCursor.key, granolaCursor.value);

  // Meeting files dropped into the KB Drive (Meet notes, transcripts, recordings).
  if (opts.includeDrive !== false) {
    try {
      const { importDriveNotes } = await import("./drive-notes.server");
      const d = await importDriveNotes();
      result.driveNotesAdded = d.imported;
      result.recordingsFiled = d.recordingsFiled;
      result.errors.push(...d.errors.slice(0, 10));
    } catch (e) {
      result.errors.push(`Drive: ${(e as Error).message}`);
    }
  }
  result.recordsAdded = newRecords.length + (result.driveNotesAdded || 0);
  result.activitiesAdded = newActivities.length;
  result.linksAdded = newLinks.length;
  result.contactsSuggested = newContacts.length;
  result.ok = result.errors.length === 0;
  return result;
}

// ── Manual note upload (file picker / drag-and-drop) ─────────

export async function uploadNote(input: { name: string; text: string; base64: string; mimeType: string; importedBy?: string }): Promise<{ recordId: string; portco: string }> {
  let text = (input.text || "").trim();
  // Word/PDF/transcript files: let Drive convert them to a Doc and read the text back.
  if (!text && input.base64) {
    const { convertToText } = await import("./drive-notes.server");
    text = (await convertToText(input.name, input.mimeType, input.base64)).trim();
  }
  if (!text) throw new Error("This file has no readable text (use .md, .txt, .docx, .pdf or .vtt).");
  return ingestNote({ text, title: input.name.replace(/\.[^.]+$/, "") || "Uploaded note", sourceType: "upload", importedBy: input.importedBy,
    upload: { name: input.name, mimeType: input.mimeType || "text/plain", base64: input.base64 } });
}

/** Shared note ingest: extract, file into Meeting Notes/<PortCo>, save records, stamp the owner. */
export async function ingestNote(input: {
  text: string; title: string; sourceType: "upload" | "drive-doc"; sourceId?: string; importedBy?: string; date?: string;
  upload?: { name: string; mimeType: string; base64: string };
  /** Existing Drive file to move into the PortCo folder instead of uploading a copy. */
  driveFileId?: string; driveUrl?: string;
}): Promise<{ recordId: string; portco: string }> {
  const text = input.text.trim();
  await ensureKnowledgeTabs();
  const candidates = await matchCandidates();
  const title = input.title;
  const ex = await extractKnowledge(text, title, candidates.names, candidates.workstreams);
  const now = new Date().toISOString();
  const date = input.date || now.slice(0, 10);
  const textHash = sha256Hex(text);
  const sourceId = input.sourceId || textHash;
  const recordId = recordIdFor(input.sourceType, sourceId);
  if ((await listKnowledgeRecords()).some((r) => r.recordId === recordId || (r.textHash === textHash && input.sourceType === "upload"))) {
    throw new Error("This note was already imported.");
  }

  let driveId = input.driveFileId || "";
  let driveUrl = input.driveUrl || "";
  const kb = process.env.GOOGLE_KB_DRIVE_ID;
  if (kb) {
    const { findOrCreateFolder } = await import("./granola.server");
    // Staging: everything lands in Unfiled Documents until reviewed.
    const co = await findOrCreateFolder("Unfiled Documents", kb, kb);
    if (input.driveFileId) {
      const { moveDriveFile } = await import("./drive-notes.server");
      await moveDriveFile(input.driveFileId, co).catch(() => undefined);
    } else if (input.upload) {
      const { uploadDriveFile } = await import("./drive.server");
      const doc = await uploadDriveFile({ ...input.upload, folderId: co, appProperties: { vp: "1" } });
      if (doc) { driveId = doc.id; driveUrl = doc.webViewLink; }
    }
  }
  const known = await knownEmails();
  const suggested = new Set((await listSuggestedContacts()).map((c) => c.email));
  const internal = getInternalConfig();
  await saveKnowledgeRecords([{
    recordId, sourceType: input.sourceType, sourceId, date, title, portco: ex.portco,
    participants: ex.people.map((p) => p.email ? `${p.name} <${p.email}>` : p.name).join("; ").slice(0, 900),
    summary: ex.summary, extractedJson: JSON.stringify(ex).slice(0, 45000), textHash,
    textRef: driveId, sourceUrl: driveUrl, createdAt: now,
  }]);
  if (input.importedBy) await setHarvestState(`importedBy:${recordId}`, input.importedBy);
  const acts = ex.activities.length ? ex.activities : [{ type: "meeting", title, person: "", summary: ex.summary, introducedTo: [] }];
  await saveHarvestedActivities(acts.map((a, i) => ({
    activityId: sha256Hex(`${recordId}:${a.type}:${i}`).slice(0, 24), recordId, date, track: input.sourceType === "upload" ? "Meeting – Upload" : "Meeting – Drive",
    type: a.type || "meeting", title: a.title || title, portco: ex.portco, person: a.person, introducedTo: formatIntroducedTo(a.introducedTo), owner: input.importedBy || "",
    summary: a.summary, sourceUrl: driveUrl, createdAt: now,
  })));
  if (ex.workstreamName && ex.portco) {
    const gid = candidates.gidByName.get(`${ex.portco}::${ex.workstreamName}`.toLowerCase()) || "";
    await saveWorkstreamLinks([{
      linkId: recordId, recordId, portco: ex.portco, workstreamGid: gid, workstreamName: ex.workstreamName,
      confidence: ex.workstreamConfidence,
      status: gid ? (ex.workstreamConfidence === "high" ? "matched" : "suggested") : "create-new",
      createdAt: now, reviewedAt: "",
    }]);
  }
  const contacts: SuggestedContact[] = [];
  for (const p of ex.people) {
    if (!p.email || known.has(p.email) || suggested.has(p.email)) continue;
    if (isInternalEmail(p.email, internal) || isNoiseEmail(p.email)) continue;
    suggested.add(p.email);
    contacts.push({
      suggestionId: sha256Hex(p.email).slice(0, 24), name: p.name, email: p.email, company: p.company,
      domain: p.email.split("@")[1] || "", portco: ex.portco, firstSeen: `${title} (${date})`.slice(0, 200),
      recordId, status: "pending", createdAt: now, reviewedAt: "",
    });
  }
  await saveSuggestedContacts(contacts);
  return { recordId, portco: ex.portco };
}
