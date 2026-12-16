import { describe, expect, it } from "vitest";
import { followUpsForWorkstream } from "./action-grouping";

describe("followUpsForWorkstream", () => {
  const list = [
    { id: "a", company: "Akka", workstreamGid: "w1" },
    { id: "b", company: "Akka", recordId: "ws:w1" },
    { id: "c", company: "Akka", workstreamGid: "w2" },
    { id: "d", company: "Akka" },
  ];
  it("lists only follow-ups tagged to that workstream, not the company's others", () => {
    expect(followUpsForWorkstream(list, "w1").map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("shows nothing when no follow-up is tagged to the workstream", () => {
    expect(followUpsForWorkstream(list, "w3")).toEqual([]);
  });
});
