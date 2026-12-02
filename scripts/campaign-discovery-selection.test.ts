import { describe, expect, it } from "vitest";
import {
  addToDiscoverySelection,
  candidateMatchKeys,
  isAlreadyInCampaign,
  isInDiscoverySelection,
  memberKeyForCandidate,
  mergeCandidates,
  toggleDiscoverySelection,
  type CandidatePerson,
} from "../src/lib/campaigns";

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
  it("preserves distinct masked Apollo contacts when merging into staged campaign candidates", () => {
    const a = p("Ann K***", "1");
    const b = p("Ann K***", "9");
    const merged = mergeCandidates([], [a, b]);
    expect(merged.added).toBe(2);
    expect(merged.skipped).toBe(0);
    expect(merged.list.map((x) => x.apolloId)).toEqual(["1", "9"]);
    expect(memberKeyForCandidate(a)).not.toBe(memberKeyForCandidate(b));
  });
  it("prevents re-adding the same Apollo contact while allowing another masked contact at the same company", () => {
    const a = p("Ann K***", "1");
    const b = p("Ann K***", "9");
    const skipKeys = new Set(candidateMatchKeys(a));
    expect(isAlreadyInCampaign(a, skipKeys)).toBe(true);
    expect(isAlreadyInCampaign(b, skipKeys)).toBe(false);
    const again = mergeCandidates([a], [a, b]);
    expect(again.added).toBe(1);
    expect(again.skipped).toBe(1);
    expect(again.list.map((x) => x.apolloId)).toEqual(["1", "9"]);
  });
  it("deduplicates cross-source matches when an email matches an already selected contact", () => {
    const sumble: CandidatePerson = { name: "Ann Kim", email: "ann@acme.com", title: "VP", company: "Acme", linkedin: "", origin: "sumble" };
    const apollo: CandidatePerson = { name: "Ann Kim", email: "ANN@acme.com", title: "VP", company: "Acme", linkedin: "", origin: "apollo", apolloId: "42" };
    const selected = addToDiscoverySelection([sumble], [apollo]);
    expect(selected).toHaveLength(1);
    expect(isInDiscoverySelection(selected, apollo)).toBe(true);
  });
});
