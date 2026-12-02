// Operator-only: dry-run by default; --apply backs up and verifies every changed cell.
import { getAccessToken, sheetsFetch } from "../src/utils/sheets.server";
import { requireSpreadsheetId } from "../src/utils/google.server";
import { withDeadline } from "../src/utils/request-deadline.server";
import { normalizeOperationsFiling, OPERATIONS_FOLDER } from "../src/lib/notes-filing";

await withDeadline("operations filing cleanup", 180_000, async step => {
  const token = await getAccessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${requireSpreadsheetId()}`;
  const folderUrl = "https://www.googleapis.com/drive/v3/files/1asfn5E42naZjeuhu1mwJk4vKXq5xT-6f?fields=id,name,parents&supportsAllDrives=true";
  async function request(url: string, body?: object, method = body ? "POST" : "GET") {
    const init = { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000) };
    const response = url.startsWith(base) ? await sheetsFetch(url, init) : await fetch(url, init);
    if (!response.ok) throw new Error(`Operations cleanup failed [${response.status}]: ${await response.text()}`);
    return response.json();
  }
  async function read(): Promise<string[][]> {
    const result = await request(`${base}/values/'Harvest State'`) as { values?: string[][] };
    return result.values || [];
  }
  step("reading fresh review destinations and the existing folder");
  const [rows, folder] = await Promise.all([read(), request(folderUrl) as Promise<{ name: string; parents: string[] }>]);
  if (normalizeOperationsFiling(folder.name) !== OPERATIONS_FOLDER) throw new Error("Folder identity changed; nothing saved");
  const edits: Array<{ index: number; before: string; after: string }> = [];
  for (let index = 1; index < rows.length; index++) {
    const row = rows[index];
    if (!row?.[0]?.startsWith("review:")) continue;
    const before = row[1] || "";
    let review: Record<string, unknown>;
    try { review = JSON.parse(before); } catch { continue; }
    const filedTo = review['filedTo'];
    if (typeof filedTo !== "string") continue;
    const after = normalizeOperationsFiling(filedTo);
    if (after !== filedTo) edits.push({ index, before, after: JSON.stringify({ ...review, filedTo: after }) });
  }
  console.log(JSON.stringify({ folderBefore: folder.name, folderAfter: OPERATIONS_FOLDER, reviewCells: edits.length, apply: process.argv.includes("--apply") }));
  if (!process.argv.includes("--apply")) return;
  if (edits.length) {
    step("backing up review state");
    const metadata = await request(`${base}?fields=sheets.properties(sheetId,title)`) as { sheets: Array<{ properties: { title: string; sheetId: number } }> };
    const sheet = metadata.sheets.find(s => s.properties.title === "Harvest State");
    if (!sheet) throw new Error("Review state tab missing");
    const backupName = `Ops filing backup ${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await request(`${base}:batchUpdate`, { requests: [{ duplicateSheet: { sourceSheetId: sheet.properties.sheetId, newSheetName: backupName } }] });
    step("checking for concurrent review edits");
    const fresh = await read();
    if (JSON.stringify(fresh) !== JSON.stringify(rows)) throw new Error("Review state changed; rerun the cleanup");
  }
  step("renaming the existing folder without moving files");
  const current = await request(folderUrl) as { name: string; parents: string[] };
  if (current.name !== folder.name || JSON.stringify(current.parents) !== JSON.stringify(folder.parents)) throw new Error("Folder changed; rerun the cleanup");
  if (current.name !== OPERATIONS_FOLDER) await request(folderUrl, { name: OPERATIONS_FOLDER }, "PATCH");
  if (edits.length) {
    step("saving only reviewed filing destinations");
    await request(`${base}/values:batchUpdate`, { valueInputOption: "RAW", data: edits.map(edit => ({ range: `'Harvest State'!B${edit.index + 1}`, values: [[edit.after]] })) });
  }
  step("verifying destinations, provenance and unchanged folder parents");
  const [saved, savedFolder] = await Promise.all([read(), request(folderUrl) as Promise<{ name: string; parents: string[] }>]);
  const expected = structuredClone(rows);
  for (const edit of edits) { const row = expected[edit.index]; if (row) row[1] = edit.after; }
  if (JSON.stringify(saved) !== JSON.stringify(expected)) throw new Error("Review verification failed; backup retained");
  if (savedFolder.name !== OPERATIONS_FOLDER || JSON.stringify(savedFolder.parents) !== JSON.stringify(folder.parents)) throw new Error("Folder verification failed");
  console.log(JSON.stringify({ verified: true, changedReviewCells: edits.length, folder: savedFolder.name, unrelatedMetadataUnchanged: true }));
});