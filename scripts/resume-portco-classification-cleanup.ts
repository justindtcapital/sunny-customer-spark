// Operator-only recovery for this cleanup kind: check fresh cell evidence, never replay saved cells.
import { getAccessToken, sheetsFetch, colLetters } from "../src/utils/sheets.server";
import { requireSpreadsheetId } from "../src/utils/google.server";
import { resolvePortcoList } from "../src/utils/portco-list.server";
import { journalClient, runJournalOperation } from "../src/utils/bulk-journal.server";
import type { CellEdit } from "./portco-classification-cleanup-plan";

const id = process.argv.find(a => a.startsWith("--operation="))?.slice(12);
if (!id) throw new Error("Cleanup operation required");
const db = await journalClient();
const { data: op, error } = await db.from("bulk_operations").select("*").eq("id", id).single();
if (error || !op || op.kind !== "portco-classification-cleanup" || op.status !== "uncertain") throw new Error("Not an interrupted PortCo cleanup");
if (Date.now() - new Date(op.updated_at).getTime() < 120000) throw new Error("Wait until the stopped operation has been quiet for two minutes");
const input = op.input as unknown as { edits: CellEdit[] };
const crmId = requireSpreadsheetId(), approved = await resolvePortcoList(), token = await getAccessToken();
const quote = (title: string) => `'${title.replaceAll("'", "''")}'`;
async function request(book: string, path: string, body?: object) {
  const r = await sheetsFetch(`https://sheets.googleapis.com/v4/spreadsheets/${book}${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error(`Recovery read/save failed ${r.status}: ${await r.text()}`);
  return r.json();
}
const meta = await request(approved.id, "?fields=sheets.properties.title") as { sheets?: { properties: { title: string } }[] };
const approvedTitle = meta.sheets?.find(s => /^portfolio companies$/i.test(s.properties.title))?.properties.title;
if (!approvedTitle) throw new Error("Approved company tab missing");
async function readAll(): Promise<Record<string, string[][]>> {
  const q = new URLSearchParams();
  const titles = ["Portfolio Companies", "PortCo Profiles", "Workstreams"];
  for (const title of titles) q.append("ranges", quote(title));
  const [crm, list] = await Promise.all([request(crmId, `/values:batchGet?${q}`), request(approved.id, `/values/${encodeURIComponent(quote(approvedTitle || ""))}`)]);
  return { ...Object.fromEntries(titles.map((title, i) => [title, crm.valueRanges?.[i]?.values || []])), "Approved PortCo List": list.values || [] };
}
const saved = await readAll();
const evidence = input.edits.map(e => ({ ...e, current: saved[e.tab]?.[e.row]?.[e.column] || "" }));
if (evidence.some(e => e.current !== e.before && e.current !== e.after)) throw new Error("A reviewed cell changed; keep the safety lock");
for (const e of evidence) {
  const rows = saved[e.tab], headers = rows?.[0] || [], nameCol = headers.indexOf(e.tab === "Workstreams" || e.tab === "PortCo Profiles" ? "Company" : "Company Name");
  if (rows?.[e.row]?.[nameCol] !== e.company) throw new Error("Row identity changed; keep the safety lock");
}
const pending = evidence.filter(e => e.current !== e.after);
console.log(JSON.stringify({ saved: evidence.length - pending.length, pending: pending.length, conflicts: 0 }));
if (!process.argv.includes("--apply")) process.exit(0);
const outcomes = evidence.map(e => ({ key: `${e.tab}:${e.row}:${e.column}`, label: e.company, status: e.current === e.after ? "changed" : "failed", reason: `${e.tab} · ${e.field}: ${e.current === e.after ? "verified saved" : "verified not saved"}` }));
const { data: closed, error: closeError } = await db.from("bulk_operations").update({ status: pending.length ? "partial" : "succeeded", execution_token: null, outcomes, summary: `Verified ${evidence.length - pending.length} saved cells; ${pending.length} remain`, reconciliation: JSON.parse(JSON.stringify({ at: new Date().toISOString(), outcomes, lockReleased: true })), updated_at: new Date().toISOString() }).eq("id", id).eq("status", "uncertain").eq("updated_at", op.updated_at).select("id");
if (closeError || !closed?.length) throw new Error("Operation changed while recovering; no lock released");
const { error: releaseError } = await db.from("bulk_operation_locks").delete().eq("resource", "shared-bulk-writes").eq("operation_id", id);
if (releaseError) throw new Error("Evidence saved, but own lock release failed");
if (pending.length) {
  const result = await runJournalOperation({ kind: "portco-classification-cleanup-resume", page: "/portfolio", actor: { userId: op.user_id, teamEmail: op.actor }, input: { approved: true, originalOperation: id, edits: pending }, run: async journal => {
    journal.step("checking pending cells again after claiming the write slot");
    const fresh = await readAll();
    if (pending.some(e => (fresh[e.tab]?.[e.row]?.[e.column] || "") !== e.before)) throw new Error("Pending cells changed; no replay started");
    journal.step("saving only cells verified not saved");
    for (const [book, isApproved] of [[crmId, false], [approved.id, true]] as const) {
      const edits = pending.filter(e => (e.tab === "Approved PortCo List") === isApproved);
      if (edits.length) await request(book, "/values:batchUpdate", { valueInputOption: "RAW", data: edits.map(e => ({ range: `${quote(isApproved ? approvedTitle : e.tab)}!${colLetters(e.column)}${e.row + 1}`, values: [[e.after]] })) });
    }
    journal.step("verifying the complete original cleanup");
    const final = await readAll();
    if (input.edits.some(e => (final[e.tab]?.[e.row]?.[e.column] || "") !== e.after)) throw new Error("Final saved-state mismatch");
    const completed = outcomes.map(o => ({ ...o, status: "changed" as const, reason: o.reason.replace("verified not saved", "verified saved on resume") }));
    await journal.checkpoint(completed);
    await request(crmId, `/values/${encodeURIComponent(quote("PortCo Change Log"))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: input.edits.map(e => [new Date().toISOString(), "Chris Falloon", `cleanup: ${e.tab}`, id, e.company, e.field, e.before, e.after]) });
    return { value: { verified: true, totalCells: input.edits.length, resumedCells: pending.length }, outcomes: completed };
  } });
  console.log(JSON.stringify(result.value));
  const { error: receiptError } = await db.from("bulk_operations").update({ status: "succeeded", outcomes: result.outcomes, summary: `All ${input.edits.length} cleanup cells verified; resumed only ${pending.length} pending cells`, reconciliation: JSON.parse(JSON.stringify({ at: new Date().toISOString(), completedBy: result.operationId, lockReleased: true })), updated_at: new Date().toISOString() }).eq("id", id).eq("status", "partial");
  if (receiptError) throw new Error("Cleanup verified, but original receipt finalization failed");
}