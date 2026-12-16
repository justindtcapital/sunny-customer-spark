// One-time operator tool (2026-12-16): load Chris's edited "1-liner / Description" list into the new
// "Short Tagline" and "Long Description" columns of Portfolio Companies and retire the old Summary text.
// Exact-name matches only. Dry-run by default; --apply backs up the CRM tab and the Drive PortCo List tab,
// writes only these cells, copies taglines to the Drive list's summary column and logs each change.
// Run: bun --env-file=.env scripts/load-portco-descriptions.ts <list.tsv> [--apply]
import { readFileSync } from "node:fs";
import { TAB_NAMES, appendSheetRows, colLetters, ensureColumn, ensureTab, fetchSheetTab, updateSheetCells } from "../src/utils/sheets.server";
import { resolvePortcoList } from "../src/utils/portco-list.server";
import { matchDescriptionList } from "../src/lib/portco-descriptions";

const file = process.argv[2];
if (!file) throw new Error("Pass the list file");
const apply = process.argv.includes("--apply");
const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
const list = readFileSync(file, "utf8").split(/\r?\n/).slice(1).map((l) => l.split("\t")).filter((c) => (c[0] || "").trim())
  .map((c) => ({ name: (c[0] || "").trim(), tagline: (c[1] || "").replace(/\s+/g, " ").trim(), description: (c[2] || "").trim() }));

const tab = TAB_NAMES.portfolio;
if (apply) { await ensureColumn(tab, "Short Tagline"); await ensureColumn(tab, "Long Description"); }
const rows = await fetchSheetTab(tab, true);
const headers = (rows[0] || []).map((h) => h.trim());
const at = (h: string) => headers.findIndex((x) => x.toLowerCase() === h);
const [nameIdx, uridIdx, tagIdx, longIdx, oldIdx] = [at("company name"), at("urid"), at("short tagline"), at("long description"), at("summary")];
const names = rows.slice(1).map((r) => (r[nameIdx] || "").trim()).filter(Boolean);
const { matched, unmatched, missing } = matchDescriptionList(list, names);
console.log(`list ${list.length} · CRM ${names.length} · matched ${matched.length}`);
console.log("In list, no single exact CRM match:", unmatched);
console.log("In CRM, not in list (left blank):", missing);
if (!apply) process.exit(0);

const backup = `${tab} Backup ${stamp} descriptions`;
await ensureTab(backup, headers);
await appendSheetRows(backup, rows.slice(1).map((r) => headers.map((_, c) => r[c] ?? "")), true);
const byName = new Map(matched.map((m) => [m.company, m]));
const updates: { range: string; value: string }[] = [];
const log: string[][] = [];
const now = new Date().toISOString();
rows.slice(1).forEach((r, i) => {
  const name = (r[nameIdx] || "").trim();
  if (!name) return;
  const m = byName.get(name);
  const set = (idx: number, field: string, value: string) => {
    const before = (r[idx] || "").trim();
    if (idx < 0 || before === value) return;
    updates.push({ range: `${colLetters(idx)}${i + 2}`, value });
    log.push([now, "Description list load", "profile", r[uridIdx] || name, name, field, before, value]);
  };
  if (m) { set(tagIdx, "Short Tagline", m.tagline); set(longIdx, "Long Description", m.description); }
  set(oldIdx, "Summary", "");
});
await updateSheetCells(tab, updates, true);
await ensureTab("PortCo Change Log", ["At", "By", "Kind", "Record ID", "Company", "Field", "Before", "After"]);
await appendSheetRows("PortCo Change Log", log, true);
console.log(`CRM: backed up to "${backup}", wrote ${updates.length} cells`);

// Drive PortCo List: duplicate its tab as a backup, then copy taglines into its summary column.
const { id, headers: auth } = await resolvePortcoList();
const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}`;
const call = async (path: string, method = "GET", body?: object) => {
  const res = await fetch(base + path, { method, headers: { ...auth, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw new Error(`PortCo List [${res.status}]: ${await res.text()}`);
  return res.json();
};
const meta = await call("?fields=sheets.properties");
const sheet = (meta.sheets.find((s: { properties: { title: string } }) => /^portfolio companies$/i.test(s.properties.title)) || meta.sheets.find((s: { properties: { title: string } }) => !/backup|archived/i.test(s.properties.title))).properties;
await call(":batchUpdate", "POST", { requests: [{ duplicateSheet: { sourceSheetId: sheet.sheetId, newSheetName: `${sheet.title} Backup ${stamp} descriptions` } }] });
const range = `'${sheet.title.replace(/'/g, "''")}'`;
const drive: string[][] = (await call(`/values/${encodeURIComponent(range)}`)).values || [];
const dh = drive[0] || [];
const dn = dh.findIndex((h) => /^(company\s*name|company|name)$/i.test(h.trim()));
const ds = dh.findIndex((h) => /^(summary|description|one[-\s]?liner)$/i.test(h.trim()));
const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const tagBy = new Map(matched.map((m) => [key(m.company), m.tagline]));
const data = drive.flatMap((r, i) => {
  const t = i > 0 ? tagBy.get(key(r[dn] || "")) : undefined;
  return t !== undefined && ds >= 0 && (r[ds] || "") !== t ? [{ range: `${range}!${colLetters(ds)}${i + 1}`, values: [[t]] }] : [];
});
if (data.length) await call("/values:batchUpdate", "POST", { valueInputOption: "RAW", data });
console.log(`Drive PortCo List: backed up and wrote ${data.length} taglines`);
