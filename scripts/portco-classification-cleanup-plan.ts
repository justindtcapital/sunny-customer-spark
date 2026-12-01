// Operator-only cleanup: exact company names, existing IDs preserved, no contact edits.
export const APPROVED_CATEGORIES: Record<string, string> = {
  Appdome: "Security", AppMap: "Cloud", Archipelo: "Security", "Aria Systems": "Cloud",
  Augment: "Supply Chain", Calamu: "Security", "Cloud 66": "Cloud", Clovyr: "Cloud",
  CMatrics: "Silicon", Datometry: "Data", AITAN: "AI", Frist: "AI", HF0: "Cloud",
  "Hyperscale RF": "Silicon", "Limitless AI Labs": "AI", Netskope: "Security",
  Ocoder: "AI", "Prime Intellect": "AI", Punchcard: "AI", Sentra: "Security",
  "Swish.ai": "AI", Enlightra: "Silicon",
};
export type CellEdit = { tab: string; row: number; column: number; company: string; field: string; before: string; after: string };
export type CleanupPlan = { edits: CellEdit[]; identities: { name: string; id: string; created: boolean }[] };

export function planCleanup(tabs: Record<string, string[][]>, approvedRows: string[][], uuid: () => string): CleanupPlan {
  const portfolio = tabs["Portfolio Companies"];
  if (!portfolio?.[0]) throw new Error("Portfolio Companies headers missing");
  const edits: CellEdit[] = [];
  const identities: CleanupPlan["identities"] = [];
  const all = { ...tabs, "Approved PortCo List": approvedRows };
  const key = (s: string) => s.trim().toLowerCase();
  const col = (rows: string[][], field: string) => {
    const index = rows[0]?.findIndex(h => key(h) === key(field)) ?? -1;
    if (index < 0) throw new Error(`Missing ${field} column`);
    return index;
  };
  const matching = (rows: string[][], nameField: string, name: string) => {
    const c = col(rows, nameField);
    return rows.flatMap((r, i) => i > 0 && key(r[c] || "") === key(name) ? [i] : []);
  };
  const put = (tab: string, row: number, field: string, name: string, after: string) => {
    const rows = all[tab];
    if (!rows) throw new Error(`Missing ${tab}`);
    const column = col(rows, field), before = rows[row]?.[column] || "";
    if (before !== after) edits.push({ tab, row, column, company: name, field, before, after });
  };
  const idCol = col(portfolio, "URID"), nameCol = col(portfolio, "Company Name");
  const seenIds = new Set<string>();
  for (const row of portfolio.slice(1)) {
    const id = (row[idCol] || "").trim();
    if (id && seenIds.has(id)) throw new Error("Duplicate existing Portfolio URID");
    if (id) seenIds.add(id);
  }
  for (const [rowIndex, row] of portfolio.entries()) {
    if (!rowIndex) continue;
    const name = row[nameCol] || "";
    if (!name) continue;
    if (matching(portfolio, "Company Name", name).length !== 1) throw new Error(`Ambiguous company ${name}`);
    const existing = (row[idCol] || "").trim();
    if (existing && !APPROVED_CATEGORIES[name] && name !== "Treeverse" && name !== "UnilinQ") continue;
    const profiles = tabs["PortCo Profiles"], workstreams = tabs["Workstreams"];
    if (!profiles || !workstreams) throw new Error("Linked tabs missing");
    const profileRows = matching(profiles, "Company", name);
    const approvedMatches = matching(approvedRows, "Company Name", name);
    if (profileRows.length !== 1 || approvedMatches.length !== 1) throw new Error(`No unique linked record for ${name}`);
    const links = [
      ...profileRows.map(i => profiles[i]?.[col(profiles, "PortCo URID")] || ""),
      ...approvedMatches.map(i => approvedRows[i]?.[col(approvedRows, "URID")] || ""),
      ...matching(workstreams, "Company", name).map(i => workstreams[i]?.[col(workstreams, "PortCo URID")] || ""),
    ].map(s => s.trim()).filter(Boolean);
    const choices = new Set([existing, ...links].filter(Boolean));
    if (choices.size > 1) throw new Error(`Conflicting IDs for ${name}`);
    const recovered = [...choices][0];
    const id = recovered || uuid();
    if (!existing && seenIds.has(id)) throw new Error(`ID belongs to another company: ${name}`);
    seenIds.add(id);
    identities.push({ name, id, created: !recovered });
    put("Portfolio Companies", rowIndex, "URID", name, id);
    for (const i of profileRows) put("PortCo Profiles", i, "PortCo URID", name, id);
    for (const i of matching(workstreams, "Company", name)) put("Workstreams", i, "PortCo URID", name, id);
    for (const i of approvedMatches) put("Approved PortCo List", i, "URID", name, id);
    const fields: Record<string, string> = {};
    if (APPROVED_CATEGORIES[name]) fields["Focus Area(s)"] = APPROVED_CATEGORIES[name];
    if (name === "Treeverse") {
      const a = approvedMatches[0];
      if (a === undefined) throw new Error("Treeverse missing");
      for (const field of ["Website", "Summary"]) {
        const value = approvedRows[a]?.[col(approvedRows, field)] || "";
        if (!value || (field === "Website" && value !== "https://lakefs.io/")) throw new Error("Approved lakeFS details missing");
        fields[field] = value;
      }
    }
    if (name === "UnilinQ") Object.assign(fields, { Website: "https://unilinq.ai/", Summary: "UnilinQ builds the Enterprise Context Layer for AI agents, a semantic middleware platform that extracts, contextualizes, and links enterprise data across systems of record." });
    if (name === "Enlightra") Object.assign(fields, { Website: "https://enlightra.com", HQ: "Lausanne, Switzerland", Summary: "Enlightra develops low-power, high-bandwidth optical interconnects and single-chip multi-color comb laser engines for AI data centers and computing infrastructure." });
    for (const [field, value] of Object.entries(fields)) {
      put("Portfolio Companies", rowIndex, field, name, value);
      for (const i of approvedMatches) put("Approved PortCo List", i, field, name, value);
    }
  }
  return { edits, identities };
}