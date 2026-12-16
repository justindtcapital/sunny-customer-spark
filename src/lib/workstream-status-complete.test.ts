import { describe, expect, it } from "vitest";
import { statusMarksComplete } from "./workstream-parse";

describe("statusMarksComplete", () => {
  it("closes a workstream when Complete is chosen", () => {
    expect(statusMarksComplete(["Complete"])).toBe(true);
    expect(statusMarksComplete("Stalled, Complete")).toBe(true);
  });
  it("keeps other statuses open, including Working to Complete", () => {
    expect(statusMarksComplete(["Working to Complete"])).toBe(false);
    expect(statusMarksComplete(["Stalled", "No Success"])).toBe(false);
    expect(statusMarksComplete([])).toBe(false);
  });
});
