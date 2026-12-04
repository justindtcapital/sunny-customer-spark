import { describe, expect, it } from "vitest";
import { companyKindVisible, priorityRank, sortActions } from "./action-sort";

describe("companyKindVisible", () => {
  it("shows every company when no company box is ticked", () => {
    const none = { portcos: false, network: false, events: false, ops: false };
    expect(companyKindVisible(none, "portcos")).toBe(true);
    expect(companyKindVisible(none, "network")).toBe(true);
    expect(companyKindVisible(none, "events")).toBe(true);
    expect(companyKindVisible(none, "ops")).toBe(true);
  });
  it("limits to the ticked company kinds otherwise", () => {
    const only = { portcos: true, network: false, events: false, ops: false };
    expect(companyKindVisible(only, "portcos")).toBe(true);
    expect(companyKindVisible(only, "network")).toBe(false);
    expect(companyKindVisible(only, "events")).toBe(false);
    expect(companyKindVisible({ portcos: false, network: false, events: true, ops: false }, "events")).toBe(true);
  });
});

describe("sortActions", () => {
  const items = [
    { company: "B", title: "b", date: "2026-11-01", due: "2026-11-20", priority: "3: Low - Could Do" },
    { company: "A", title: "a", date: "2026-11-05", due: "", priority: "1: High - Must Do" },
    { company: "C", title: "c", date: "", due: "2026-11-10", priority: "2: Med - Should Do" },
  ];
  it("Date puts the newest first and undated last", () => {
    expect(sortActions(items, "date").map((i) => i.title)).toEqual(["a", "b", "c"]);
  });
  it("Due date puts the soonest first and no due date last", () => {
    expect(sortActions(items, "due").map((i) => i.title)).toEqual(["c", "b", "a"]);
  });
  it("Priority orders Must, Should, Could", () => {
    expect(sortActions(items, "priority").map((i) => i.title)).toEqual(["a", "c", "b"]);
  });
  it("ranks unprioritised items after Could Do", () => {
    expect(priorityRank("")).toBeGreaterThan(priorityRank("3. Could Do"));
  });
});

import { abbreviateTitle, networkGroupKey } from "./action-sort";

describe("abbreviateTitle", () => {
  it("drops the company and track prefix", () => {
    expect(abbreviateTitle("Acme – GTM: Intro to Dell sales", "Acme")).toBe("Intro to Dell sales");
  });
  it("cuts long titles at a word boundary with an ellipsis", () => {
    expect(abbreviateTitle("Send the updated partnership deck to the whole team", "", 30)).toBe("Send the updated partnership…");
  });
});

describe("networkGroupKey", () => {
  it("uses the contact's first company", () => {
    expect(networkGroupKey("NVIDIA, Dell", "Chris Brown")).toBe("NVIDIA");
  });
  it("falls back to the contact's name with no company", () => {
    expect(networkGroupKey("", "Chris Brown")).toBe("Chris Brown");
  });
});
