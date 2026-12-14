import { describe, expect, it } from "vitest";
import { mayFillMissing, repairToolInput, type ToolJsonSchema } from "./vic-tool-repair";

const search: ToolJsonSchema = {
  type: "object",
  properties: { query: { type: "string" }, offset: { type: "integer" }, limit: { type: "integer" }, tags: { type: "array", items: { type: "string" } }, kind: { type: "string", enum: ["a", "b"] } },
  required: ["query"],
};

describe("repairToolInput", () => {
  it("fills a missing required text field so a list-everything lookup runs", () => {
    expect(repairToolInput({ limit: 1 }, search, true)).toEqual({ limit: 1, query: "" });
  });
  it("drops nulls sent for optional fields", () => {
    expect(repairToolInput({ query: "", limit: null, tags: null }, search, true)).toEqual({ query: "" });
  });
  it("never invents a required number or pick-list value", () => {
    const s: ToolJsonSchema = { type: "object", properties: { days: { type: "integer" }, kind: { type: "string", enum: ["a", "b"] } }, required: ["days", "kind"] };
    expect(repairToolInput({}, s, true)).toEqual({});
  });
  it("leaves proposals incomplete rather than filling blanks", () => {
    expect(mayFillMissing("proposeContactUpdate")).toBe(false);
    expect(mayFillMissing("searchPortcos")).toBe(true);
    expect(repairToolInput({ limit: null }, search, false)).toEqual({});
  });
  it("keeps valid input unchanged", () => {
    const ok = { query: "kuali", limit: 5, tags: ["x"] };
    expect(repairToolInput(ok, search, true)).toEqual(ok);
  });
});
