// Operator import: dry-run by default, stable identity/domain matches, gap-only writes and backups.
import { readFileSync, writeFileSync } from "node:fs";
import { getAccessToken, sheetsFetch, colLetters } from "../src/utils/sheets.server";
import { requireSpreadsheetId } from "../src/utils/google.server";
import { resolvePortcoList } from "../src/utils/portco-list.server";
import { missingInvestmentFields, roundFieldsFromSource, INVESTMENT_DATE_FIELDS, ROUND_FINANCIAL_FIELDS } from "../src/lib/portco-investment";
import { runJournalOperation } from "../src/utils/bulk-journal.server";
const crmId = requireSpreadsheetId(), source = await resolvePortcoList(), token = await getAccessToken();
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
async function request(id: string, path: string, body?: object) {
  const r = await sheetsFetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw Error(`Investment import [${r.status}]: ${await r.text()}`);
  return r.json();
}
async function snapshot(id: string, title: string) {
  const meta = await request(id, "?fields=sheets.properties(sheetId,title)");
  const sheet = meta.sheets.find((s: { properties: { title: string } }) => s.properties.title === title)?.properties;
  if (!sheet) throw Error(`Missing ${title}`);
  const values = await request(id, `/values/${quote(title)}?valueRenderOption=FORMATTED_VALUE`);
  return { sheet, rows: values.values as string[][] };
}
const sourceMeta = await request(source.id, "?fields=sheets.properties");
const sourceTitle = sourceMeta.sheets.find((s: { properties: { title: string } }) => /^portfolio companies$/i.test(s.properties.title))?.properties.title;
if (!sourceTitle) throw Error("Approved source tab missing");
const [profiles, approved, companies] = await Promise.all([snapshot(crmId, "PortCo Profiles"), snapshot(source.id, sourceTitle), snapshot(crmId, "Portfolio Companies")]);
const headers = [...profiles.rows[0] || []];
for (const f of [...INVESTMENT_DATE_FIELDS, ...ROUND_FINANCIAL_FIELDS]) if (!headers.includes(f)) headers.push(f);
const col = (h: string) => headers.indexOf(h);
const sourceHeaders = approved.rows[0] || [];
const cells = (h: string[], r: string[]) => Object.fromEntries(h.map((k, i) => [k, r[i] || ""]));
const nameKey = (s: string) => s.trim().toLowerCase();
const domain = (s: string) => { try { return new URL(s).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const crm = companies.rows.slice(1).map(r => cells(companies.rows[0] || [], r));
const staged = profiles.rows.slice(1).map(r => cells(headers, r));
const edits: { row: number; field: string; before: string; after: string; company: string; urid: string }[] = [];
const unmatched: string[] = [];
for (const row of approved.rows.slice(1)) {
  const fields = cells(sourceHeaders, row), name = fields["Company Name"] || "";
  if (!name) continue;
  let hits = staged.map((p, i) => ({ p, i })).filter(({ p }) => fields["URID"] ? p["PortCo URID"] === fields["URID"] : nameKey(p["Company"] || "") === nameKey(name));
  if (!hits.length && domain(fields["Website"] || "")) {
    const matching = crm.filter(c => domain(c["Website"] || "") === domain(fields["Website"] || ""));
    if (matching.length === 1) hits = staged.map((p, i) => ({ p, i })).filter(({ p }) => p["PortCo URID"] === matching[0]?.["URID"]);
  }
  if (hits.length !== 1) { unmatched.push(name); continue; }
  const hit = hits[0]; if (!hit) continue;
  for (const [field, after] of Object.entries(missingInvestmentFields(hit.p, roundFieldsFromSource(sourceHeaders, row)))) {
    edits.push({ row: hit.i + 2, field, before: hit.p[field] || "", after, company: hit.p["Company"] || name, urid: hit.p["PortCo URID"] || "" }); hit.p[field] = after;
  }
}
const report = { cells: edits.length, companies: new Set(edits.map(e => e.urid)).size, roundDates: edits.filter(e => e.field === "Most Recent Round Date").length, unmatched, edits };
writeFileSync("/tmp/browser/investment/import-plan.json", JSON.stringify(report));
console.log(JSON.stringify({ ...report, edits: undefined }));
if (!process.argv.includes("--apply")) process.exit(0);
const session = JSON.parse(readFileSync("/root/.cache/lovable-auth/session.json", "utf8"));
const actorId = session.user?.id || session.session?.user?.id || session.user_id;
if (!actorId) throw Error("Verified operator session required");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await request(crmId, ":batchUpdate", { requests: [{ duplicateSheet: { sourceSheetId: profiles.sheet.sheetId, newSheetName: `Investment backup ${stamp}` } }] });
const result = await runJournalOperation({ kind: "portco-investment-import", page: "/portfolio", actor: { userId: actorId, teamEmail: "chrisf@dt-capital.net" }, input: { approved: true, edits }, run: async journal => {
  journal.step("checking investment records for conflicts");
  const [fresh, freshApproved] = await Promise.all([snapshot(crmId, "PortCo Profiles"), snapshot(source.id, sourceTitle)]);
  if (JSON.stringify(fresh.rows) !== JSON.stringify(profiles.rows) || JSON.stringify(freshApproved.rows) !== JSON.stringify(approved.rows)) throw Error("Source changed; no writes made");
  journal.step("saving available investment details and empty date columns");
  await request(crmId, "/values:batchUpdate", { valueInputOption: "RAW", data: [{ range: "'PortCo Profiles'!A1", values: [headers] }, ...edits.map(e => ({ range: `'PortCo Profiles'!${colLetters(col(e.field))}${e.row}`, values: [[e.after]] }))] });
  journal.step("verifying every investment field and preserving unrelated data");
  const saved = await snapshot(crmId, "PortCo Profiles");
  const expected = [headers, ...staged.map(p => headers.map(h => p[h] || ""))];
  const normalized = (rows: string[][]) => rows.map(r => headers.map((_, i) => r[i] || ""));
  if (JSON.stringify(normalized(saved.rows)) !== JSON.stringify(expected)) throw Error("Read-back mismatch; backup retained");
  journal.step("logging investment import provenance");
  await request(crmId, "/values/'PortCo Change Log':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS", { values: edits.map(e => [new Date().toISOString(), "Chris Falloon", `investment import: ${source.file}`, e.urid, e.company, e.field, e.before, e.after]) });
  const outcomes = [...new Set(edits.map(e => e.urid))].map(key => ({ key, label: edits.find(e => e.urid === key)?.company || key, status: "changed" as const }));
  return { value: { verified: true, cells: edits.length, companies: outcomes.length, unmatched }, outcomes };
} });
console.log(JSON.stringify(result.value));