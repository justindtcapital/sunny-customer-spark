import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BulkOutcome } from "@/lib/bulk-operation";

const store = vi.hoisted(() => ({ contacts: [] as string[][], portcos: [] as string[][], writes: [] as { tab: string; range: string; value: string }[], checkpoints: [] as BulkOutcome[][] }));
vi.mock("./sheets.server", () => ({
  TAB_NAMES: { contacts: "Contacts", portfolio: "Portfolio Companies", fieldProvenance: "Field Provenance" },
  fetchSheetTab: vi.fn(async (tab: string, fresh: boolean) => {
    if (!fresh) throw new Error("Domain audit and approval must use fresh saved values");
    return (tab === "Contacts" ? store.contacts : store.portcos).map(r => [...r]);
  }),
  ensureColumn: vi.fn(), ensureTab: vi.fn(), appendSheetRows: vi.fn(),
  colLetters: (index: number) => String.fromCharCode(65 + index),
  updateSheetCells: vi.fn(async (tab: string, updates: { range: string; value: string }[], literal: boolean) => {
    if (!literal) throw new Error("Domain edits must use literal cell writes");
    for (const update of updates) {
      store.writes.push({ tab, ...update });
      const match = /^([A-Z])(\d+)$/.exec(update.range);
      if (!match?.[1] || !match[2]) throw new Error("Unexpected test range");
      const rows = tab === "Contacts" ? store.contacts : store.portcos;
      const row = rows[Number(match[2]) - 1];
      if (!row) throw new Error("Missing row");
      row[match[1].charCodeAt(0) - 65] = update.value;
    }
  }),
}));
vi.mock("./bulk-journal.server", () => ({
  runJournalOperation: async (options: { run: (journal: { id: string; prior: BulkOutcome[]; step: (name: string) => void; checkpoint: (outcomes: BulkOutcome[]) => Promise<void> }) => Promise<unknown> }) => options.run({ id: "test-op", prior: [], step: vi.fn(), checkpoint: async outcomes => { store.checkpoints.push(structuredClone(outcomes)); } }),
}));
import { previewDomainEdits, readDomainRecords, saveReviewedDomainEdits } from "./vic-domain-edits.server";
const actor = { userId: "test-user", teamEmail: "test@example.com" };
const edit = { entity: "contact" as const, urid: "p1", field: "primaryArea" as const, value: "Security" as const };
describe("V.I.C. domain audit and approved bulk persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks(); store.writes = []; store.checkpoints = [];
    store.contacts = [
      ["Name", "URID", "Company", "Role", "Relationship Status", "Primary Area of Interest", "Areas of Interest"],
      ["Person One", "p1", "Example", "CISO", "Council", "Other", "Security, AI"],
      ["Person Two", "p2", "Example", "Data lead", "Prospecting", "", "Data"],
      ["Merged Person", "merged", "Example", "CISO", "Merged", "Security", "Security"],
    ];
    store.portcos = [["Company Name", "URID", "Focus Area(s)", "Summary", "Website"], ["Example PortCo", "pc1", "", "Data infrastructure", "https://example.com"]];
  });
  it("audits Network and Prospecting raw saved classifications without inferred defaults", async () => {
    const records = await readDomainRecords("all");
    expect(records.map(r => r.urid)).toEqual(["p1", "p2", "pc1"]);
    expect(records.find(r => r.urid === "p2")?.current).toBe("");
    expect(records.find(r => r.urid === "pc1")?.current).toBe("");
    expect(store.writes).toHaveLength(0);
  });
  it("only proposes and flags uncertainty without writing", async () => {
    const preview = await previewDomainEdits([{ edit, reason: "Recorded CISO role", confidence: "needs_review" }]);
    expect(preview.status).toBe("awaiting_review");
    expect(preview.edits[0]?.expected).toBe("Other");
    expect(preview.edits[0]?.confidence).toBe("needs_review");
    expect(store.writes).toHaveLength(0);
  });
  it("bulk saves only selected classification cells and verifies them, preserving ratings and interests", async () => {
    const result = await saveReviewedDomainEdits({ operationId: "test", edits: [{ edit, expected: "Other" }, { edit: { ...edit, urid: "p2", value: "AI & Data" }, expected: "" }] }, actor);
    expect(result.value.updated).toBe(2);
    expect(store.writes).toEqual([{ tab: "Contacts", range: "F2", value: "Security" }, { tab: "Contacts", range: "F3", value: "AI & Data" }]);
    expect(store.contacts[1]?.[4]).toBe("Council");
    expect(store.contacts[1]?.[6]).toBe("Security, AI");
    expect(store.contacts[2]?.[4]).toBe("Prospecting");
    expect(result.outcomes.map(o => o.status)).toEqual(["changed", "changed"]);
  });
  it("blocks the whole batch before writes when any reviewed value changed", async () => {
    const result = await saveReviewedDomainEdits({ operationId: "test", edits: [{ edit, expected: "Logistics" }, { edit: { ...edit, urid: "p2" }, expected: "" }] }, actor);
    expect(result.value.updated).toBe(0);
    expect(result.outcomes.every(o => o.status === "blocked")).toBe(true);
    expect(store.writes).toHaveLength(0);
  });
  it("does not rewrite classifications on replay", async () => {
    const input = { operationId: "test", edits: [{ edit, expected: "Other" }] };
    await saveReviewedDomainEdits(input, actor);
    store.writes = [];
    const repeated = await saveReviewedDomainEdits(input, actor);
    expect(repeated.value.unchanged).toBe(1);
    expect(store.writes).toHaveLength(0);
  });
});