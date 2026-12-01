import { createServerOnlyFn } from "@tanstack/react-start";
import { domainEditKey, resolveDomainEdit, type ApprovedDomainEdit, type DomainProposal, type DomainRecord, type DomainSuggestion } from "@/lib/vic-domain-edits";
import type { BulkOutcome } from "@/lib/bulk-operation";
import { fetchSheetTab, TAB_NAMES, colLetters, updateSheetCells, ensureColumn, ensureTab, appendSheetRows } from "./sheets.server";
import { runJournalOperation, type JournalActor } from "./bulk-journal.server";

export const readDomainRecords = createServerOnlyFn(async (scope: "contact" | "portco" | "all", fresh = true): Promise<DomainRecord[]> => {
  const kinds = scope === "all" ? ["contact", "portco"] as const : [scope];
  const groups = await Promise.all(kinds.map(async entity => {
    const rows = await fetchSheetTab(entity === "contact" ? TAB_NAMES.contacts : TAB_NAMES.portfolio, fresh);
    const headers = (rows[0] || []).map(h => h.trim().toLowerCase());
    const at = (row: string[], header: string) => (row[headers.indexOf(header)] || "").trim();
    return rows.flatMap((row, index): DomainRecord[] => {
      if (index === 0 || /^(merged|removed)$/i.test(at(row, "relationship status"))) return [];
      const name = at(row, entity === "contact" ? "name" : "company name");
      if (!name) return [];
      const column = headers.indexOf(entity === "contact" ? "primary area of interest" : "focus area(s)");
      return [{ entity, urid: at(row, "urid"), name, company: entity === "contact" ? at(row, "company") : name,
        current: column < 0 ? "" : (row[column] || "").trim(), row: index + 1, column,
        evidence: entity === "contact" ? [at(row, "role"), at(row, "industry category"), at(row, "areas of interest")].filter(Boolean).join(" · ")
          : [at(row, "summary"), at(row, "website")].filter(Boolean).join(" · "),
      }];
    });
  }));
  return groups.flat();
});

export const previewDomainEdits = createServerOnlyFn(async (suggestions: DomainSuggestion[]) => {
  const records = await readDomainRecords("all");
  const seen = new Set<string>();
  const edits: DomainProposal[] = [];
  const rejected: string[] = [];
  for (const s of suggestions) {
    const key = domainEditKey(s.edit);
    if (seen.has(key)) { rejected.push(`Repeated classification for ${s.edit.urid}; submit one choice per record.`); continue; }
    seen.add(key);
    const matches = records.filter(r => r.entity === s.edit.entity && r.urid === s.edit.urid);
    const r = matches.length === 1 ? matches[0] : undefined;
    if (!r) { rejected.push(`${s.edit.urid}: no unique record; audit again.`); continue; }
    if (r.current === s.edit.value) continue;
    edits.push({ edit: s.edit, expected: r.current, name: r.name, company: r.company, reason: s.reason, confidence: s.confidence });
  }
  return { status: "awaiting_review" as const, edits, rejected };
});

/** One read and one batch write for the approved list; unrelated cells stay intact. */
const mirrorDomains = createServerOnlyFn(async (records: { record: DomainRecord; value: string }[]) => {
  if (!records.length) return "";
  try {
    const { resolvePortcoList } = await import("./portco-list.server");
    const { planPortcoMirror } = await import("@/lib/portco-sheet-sync");
    const { id, headers } = await resolvePortcoList();
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}`;
    const call = async (path: string, body?: object) => {
      const res = await fetch(base + path, { method: body ? "POST" : "GET", headers: { ...headers, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(12_000) });
      if (!res.ok) throw new Error("Approved PortCo List update unavailable.");
      return res.json();
    };
    const meta = await call("?fields=sheets.properties") as { sheets?: { properties: { title: string } }[] };
    const title = meta.sheets?.find(s => /^portfolio companies$/i.test(s.properties.title))?.properties.title
      || meta.sheets?.find(s => !/backup|archived/i.test(s.properties.title))?.properties.title;
    if (!title) throw new Error("Approved PortCo List tab missing.");
    const range = `'${title.replace(/'/g, "''")}'`;
    const load = async () => ((await call(`/values/${encodeURIComponent(range)}`)) as { values?: string[][] }).values || [];
    const rows = await load();
    const data: { range: string; values: string[][] }[] = [];
    const verify: { row: number; column: number; value: string }[] = [];
    for (const { record, value } of records) {
      const plan = planPortcoMirror(rows, { urid: record.urid, name: record.name, focusArea: value });
      const column = (rows[0] || []).findIndex(h => /^(focus area\(s\)|focus areas?|sector)$/i.test(h.trim()));
      if (column < 0) throw new Error("Approved PortCo List focus column missing.");
      if (plan.append) throw new Error("Approved PortCo List company missing; use the company editor to synchronize it.");
      data.push({ range: `${range}!${colLetters(column)}${plan.rowIndex + 1}`, values: [[value]] });
      verify.push({ row: plan.rowIndex, column, value });
    }
    await call("/values:batchUpdate", { valueInputOption: "RAW", data });
    const saved = await load();
    if (verify.some(v => saved[v.row]?.[v.column] !== v.value)) throw new Error("Approved PortCo List verification failed.");
    return "";
  } catch {
    return "CRM saved; approved PortCo List sync needs retry from the company editor.";
  }
});

export const saveReviewedDomainEdits = createServerOnlyFn(async (input: { operationId: string; edits: ApprovedDomainEdit[] }, actor: JournalActor) => {
  if (new Set(input.edits.map(r => domainEditKey(r.edit))).size !== input.edits.length) throw new Error("Select only one classification per record.");
  return runJournalOperation({ id: input.operationId, kind: "vic-domain-classifications", page: "/vic", input, actor, run: async journal => {
    journal.step("reading current classifications and checking conflicts");
    if (input.edits.some(r => r.edit.entity === "contact")) await ensureColumn(TAB_NAMES.contacts, "Primary Area of Interest");
    const records = await readDomainRecords("all");
    // A pre-write conflict is a completed, blocked operation, not an interrupted write requiring a lock.
    const conflicts: string[] = [];
    const resolved = input.edits.flatMap(request => {
      try { return [{ ...resolveDomainEdit(records, request), request }]; }
      catch (e) { conflicts.push(e instanceof Error ? e.message : "Classification conflict."); return []; }
    });
    if (conflicts.length) return {
      value: { updated: 0, unchanged: 0, warning: `No classifications changed: ${conflicts.join(" ")}` },
      outcomes: input.edits.map(request => ({ key: domainEditKey(request.edit), label: request.edit.urid, status: "blocked" as const, reason: conflicts.join(" "), from: request.expected, to: request.edit.value })),
    };
    const changed = resolved.filter(r => !r.unchanged);
    const outcomes: BulkOutcome[] = resolved.map(r => ({ key: domainEditKey(r.request.edit), label: r.record.name, status: r.unchanged ? "already_complete" : "pending", from: r.record.current, to: r.request.edit.value, reason: r.unchanged ? "Already has the approved classification." : "Approved; awaiting save verification." }));
    await journal.checkpoint(outcomes);
    journal.step("saving approved classification cells only");
    for (const entity of ["contact", "portco"] as const) {
      await updateSheetCells(entity === "contact" ? TAB_NAMES.contacts : TAB_NAMES.portfolio,
        changed.filter(r => r.record.entity === entity).map(r => ({ range: `${colLetters(r.record.column)}${r.record.row}`, value: r.request.edit.value })), true);
    }
    journal.step("reading back every approved classification");
    const saved = await readDomainRecords("all");
    for (const r of resolved) {
      const matches = saved.filter(s => s.entity === r.record.entity && s.urid === r.record.urid);
      if (matches.length !== 1 || matches[0]?.current !== r.request.edit.value) throw new Error("Saved-state verification failed; review the operation before retrying.");
    }
    journal.step("recording manual classification provenance");
    const people = changed.filter(r => r.record.entity === "contact");
    if (people.length) {
      await ensureTab(TAB_NAMES.fieldProvenance, ["Email", "Field", "Source", "Timestamp", "URID"]);
      await ensureColumn(TAB_NAMES.fieldProvenance, "URID");
      await appendSheetRows(TAB_NAMES.fieldProvenance, people.map(r => ["", "primaryArea", "user", new Date().toISOString(), r.record.urid]), true);
    }
    journal.step("synchronizing approved PortCo classifications");
    // Include unchanged choices: an explicit retry can repair a prior mirror failure without rewriting CRM cells.
    const warning = await mirrorDomains(resolved.filter(r => r.record.entity === "portco").map(r => ({ record: r.record, value: r.request.edit.value })));
    for (const outcome of outcomes) if (outcome.status === "pending") { outcome.status = "changed"; outcome.reason = "Approved classification saved and verified."; }
    if (warning) for (const outcome of outcomes) if (outcome.key.startsWith("portco:")) outcome.reason += ` ${warning}`;
    await journal.checkpoint(outcomes);
    return { value: { updated: changed.length, unchanged: resolved.length - changed.length, warning }, outcomes };
  } });
});