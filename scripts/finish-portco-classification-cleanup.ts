// Operator-only, dry-run by default. --apply requires --actor-id=<verified auth UUID>.
// Snapshots live in Google backup tabs; all business writes share the existing bulk journal lock.
import { getAccessToken, sheetsFetch, colLetters } from "../src/utils/sheets.server";
import { requireSpreadsheetId } from "../src/utils/google.server";
import { resolvePortcoList } from "../src/utils/portco-list.server";
import { runJournalOperation } from "../src/utils/bulk-journal.server";
import { planCleanup } from "./portco-classification-cleanup-plan";

type Sheet = { sheetId: number; title: string };
type Snapshot = { sheet: Sheet; rows: string[][] };
const crmId = requireSpreadsheetId(), approvedId = (await resolvePortcoList()).id;
const token = await getAccessToken();
async function request(id: string, path: string, body?: object) {
  const response = await sheetsFetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(`Company cleanup failed [${response.status}]: ${await response.text()}`);
  return response.json();
}
const quote = (title: string) => `'${title.replaceAll("'", "''")}'`;
async function read(id: string, titles?: string[]): Promise<Snapshot[]> {
  const meta = await request(id, "?fields=sheets.properties(sheetId,title)") as { sheets?: { properties: Sheet }[] };
  const sheets = (meta.sheets || []).map(s => s.properties);
  const selected = titles ? titles.map(t => sheets.find(s => s.title === t)) : [sheets.find(s => /^portfolio companies$/i.test(s.title))];
  const chosen: Sheet[] = [];
  for (const s of selected) { if (!s) throw new Error("Company cleanup tab missing"); chosen.push(s); }
  const query = new URLSearchParams();
  for (const s of chosen) query.append("ranges", quote(s.title));
  const values = await request(id, `/values:batchGet?${query}`) as { valueRanges?: { values?: string[][] }[] };
  return chosen.map((sheet, i) => ({ sheet, rows: values.valueRanges?.[i]?.values || [] }));
}
const titles = ["Portfolio Companies", "PortCo Profiles", "Workstreams"];
const [crm, approved] = await Promise.all([read(crmId, titles), read(approvedId)]);
const activeApproved = approved[0];
if (!activeApproved) throw new Error("Approved company sheet missing");
const tabs = Object.fromEntries(crm.map(s => [s.sheet.title, s.rows]));
const plan = planCleanup(tabs, activeApproved.rows, () => crypto.randomUUID());
console.log(JSON.stringify({ newIds: plan.identities.filter(i => i.created).length, cells: plan.edits.length, classifications: plan.edits.filter(e => e.tab === "Portfolio Companies" && e.field === "Focus Area(s)").map(e => ({ company: e.company, before: e.before, after: e.after })) }));
if (!process.argv.includes("--apply") || !plan.edits.length) process.exit(0);
const actorId = process.argv.find(a => a.startsWith("--actor-id="))?.slice(11);
if (!actorId || !/^[0-9a-f-]{36}$/i.test(actorId)) throw new Error("Verified actor ID required");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
// Back up every affected tab before touching any live cell, including the approved list.
for (const [id, snapshots] of [[crmId, crm], [approvedId, approved]] as const) {
  await request(id, ":batchUpdate", { requests: snapshots.map(s => ({ duplicateSheet: { sourceSheetId: s.sheet.sheetId, newSheetName: `Cleanup backup ${s.sheet.sheetId} ${stamp}` } })) });
}
console.log("All four affected tabs backed up");
function normalize(rows: string[][]) {
  return rows.map(row => { const r = [...row]; while (r.length && !r[r.length - 1]) r.pop(); return r; });
}
const expected = structuredClone({ ...tabs, "Approved PortCo List": activeApproved.rows });
for (const edit of plan.edits) {
  const row = expected[edit.tab]?.[edit.row];
  if (!row) throw new Error("Planned row missing");
  while (row.length <= edit.column) row.push("");
  row[edit.column] = edit.after;
}
const result = await runJournalOperation({
  kind: "portco-classification-cleanup", page: "/portfolio", actor: { userId: actorId, teamEmail: "chris.falloon@dell.com" }, input: { approved: true, edits: plan.edits },
  run: async journal => {
    journal.step("checking all source rows for conflicts");
    const [freshCrm, freshApproved] = await Promise.all([read(crmId, titles), read(approvedId, [activeApproved.sheet.title])]);
    for (const s of freshCrm) if (JSON.stringify(s.rows) !== JSON.stringify(tabs[s.sheet.title])) throw new Error("CRM changed during review; no writes started");
    if (JSON.stringify(freshApproved[0]?.rows) !== JSON.stringify(activeApproved.rows)) throw new Error("Approved list changed during review; no writes started");
    journal.step("saving only the approved identity and classification cells");
    for (const [id, isApproved] of [[crmId, false], [approvedId, true]] as const) {
      const edits = plan.edits.filter(e => (e.tab === "Approved PortCo List") === isApproved);
      await request(id, "/values:batchUpdate", { valueInputOption: "RAW", data: edits.map(e => ({ range: `${quote(isApproved ? activeApproved.sheet.title : e.tab)}!${colLetters(e.column)}${e.row + 1}`, values: [[e.after]] })) });
    }
    journal.step("reading back every company cell and checking unrelated fields");
    const [savedCrm, savedApproved] = await Promise.all([read(crmId, titles), read(approvedId, [activeApproved.sheet.title])]);
    for (const s of savedCrm) if (JSON.stringify(normalize(s.rows)) !== JSON.stringify(normalize(expected[s.sheet.title] || []))) throw new Error(`Read-back mismatch in ${s.sheet.title}; backups retained`);
    if (JSON.stringify(normalize(savedApproved[0]?.rows || [])) !== JSON.stringify(normalize(expected["Approved PortCo List"] || []))) throw new Error("Approved list read-back mismatch; backups retained");
    journal.step("recording the before-and-after receipt");
    const uniqueNames = [...new Set(plan.edits.map(e => e.company))];
    const outcomes = uniqueNames.map(name => ({ key: plan.identities.find(i => i.name === name)?.id || name, label: name, status: "changed" as const, reason: plan.edits.filter(e => e.company === name && e.tab === "Portfolio Companies").map(e => `${e.field}: ${e.before || "blank"} → ${e.after}`).join(" · ") }));
    await journal.checkpoint(outcomes);
    await request(crmId, `/values/${encodeURIComponent(quote("PortCo Change Log"))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: plan.edits.map(e => [new Date().toISOString(), "Chris Falloon", `cleanup: ${e.tab}`, plan.identities.find(i => i.name === e.company)?.id || "", e.company, e.field, e.before, e.after]) });
    return { value: { verified: true, newIds: plan.identities.filter(i => i.created).length, classifications: plan.edits.filter(e => e.tab === "Portfolio Companies" && e.field === "Focus Area(s)").length, companies: uniqueNames.length, backupStamp: stamp }, outcomes };
  },
});
console.log(JSON.stringify(result.value));