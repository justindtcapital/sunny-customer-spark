import { describe, expect, it } from "vitest";
import { addToDiscoverySelection, toggleDiscoverySelection, type CandidatePerson } from "../src/lib/campaigns";

const p = (name: string, apolloId?: string, company = "Acme"): CandidatePerson => ({
  name, email: "", title: "", company, linkedin: "", origin: "apollo", apolloId,
});

describe("campaign discovery selection", () => {
  it("toggles a person on and off", () => {
    const a = p("Ann K***", "1");
    const on = toggleDiscoverySelection([], a);
    expect(on).toHaveLength(1);
    expect(toggleDiscoverySelection(on, a)).toHaveLength(0);
  });
  it("keeps selections when the same person appears in a later search", () => {
    const first = addToDiscoverySelection([], [p("Ann K***", "1"), p("Bob R***", "2")]);
    const again = addToDiscoverySelection(first, [p("Ann K***", "1"), p("Cy D***", "3")]);
    expect(again.map((x) => x.apolloId)).toEqual(["1", "2", "3"]);
  });
  it("treats different Apollo ids with the same masked name as different people", () => {
    const s = addToDiscoverySelection([], [p("Ann K***", "1"), p("Ann K***", "9")]);
    expect(s).toHaveLength(2);
  });
  it("does not mutate the existing selection", () => {
    const base = [p("Ann K***", "1")];
    toggleDiscoverySelection(base, p("Bob", "2"));
    expect(base).toHaveLength(1);
  });
});
