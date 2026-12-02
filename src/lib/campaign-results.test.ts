import { describe, expect, it } from "vitest";
import { RESULT_LABEL, RESULT_OPTIONS, attendeesToRegister, campaignTypeOf, isConfirmedResult, isEventType, statusAfterAddingPeople, latestResults, ownerInitials, resultCounts, resultOptionsFor } from "./campaign-results";

describe("campaign results", () => {
  it("four types: Event outreach, Event follow-up, Network outreach, Business development", () => {
    expect(["Event outreach", "Event follow-up", "Network outreach", "Business development"].map(campaignTypeOf))
      .toEqual(["Event", "EventFollowUp", "Network", "BD"]);
  });
  it("both event types allow Attending; network and BD do not", () => {
    expect((["Event", "EventFollowUp", "Network", "BD"] as const).map(isEventType)).toEqual([true, true, false, false]);
  });
  it("older purposes fold into the types (demand is event outreach)", () => {
    expect(["PortCo demand gen", "Network development", "General outreach", ""].map(campaignTypeOf))
      .toEqual(["Event", "Network", "Network", "Network"]);
  });
  it("owner initials use full team names", () => {
    expect(ownerInitials("Chris Falloon")).toBe("CF");
    expect(ownerInitials("Shane Earley")).toBe("SE");
  });
  it("latest mark per person wins, so changes never duplicate", () => {
    const m = latestResults([
      { campaignId: "c", personKey: "a@x.com", result: "no-reply", followUpOwner: "", followUpDue: "", by: "", at: "2026-01-01" },
      { campaignId: "c", personKey: "A@x.com", result: "attending", followUpOwner: "", followUpDue: "", by: "", at: "2026-01-02" },
    ]);
    expect(m.size).toBe(1);
    expect(m.get("c|a@x.com")?.result).toBe("attending");
    expect(resultCounts(["a@x.com", "b@x.com"], m, "c")).toMatchObject({ confirmed: 1, attending: 0, unmarked: 1 });
  });
  it("the five results are Message sent, No reply, Declined, Followed up, Confirmed in exact order", () => {
    expect(RESULT_OPTIONS).toEqual(["message-sent", "no-reply", "declined", "followed-up", "confirmed"]);
    expect(RESULT_OPTIONS.map((o) => RESULT_LABEL[o])).toEqual([
      "Message sent",
      "No reply",
      "Declined",
      "Followed up",
      "Confirmed",
    ]);
  });
  it("resultOptionsFor keeps exact order and appends legacy marks only on rows that still have them", () => {
    expect(resultOptionsFor("")).toEqual(["message-sent", "no-reply", "declined", "followed-up", "confirmed"]);
    expect(resultOptionsFor("message-sent")).toEqual(["message-sent", "no-reply", "declined", "followed-up", "confirmed"]);
    expect(resultOptionsFor("followed-up")).toEqual(["message-sent", "no-reply", "declined", "followed-up", "confirmed"]);
    expect(resultOptionsFor("follow-up")).toEqual(["message-sent", "no-reply", "declined", "followed-up", "confirmed", "follow-up"]);
    expect(resultOptionsFor("interested")).toEqual(["message-sent", "no-reply", "declined", "followed-up", "confirmed", "interested"]);
  });
  it("counts Message sent and Followed up alongside other statuses", () => {
    const m = latestResults([
      { campaignId: "c", personKey: "a@x.com", result: "message-sent", followUpOwner: "", followUpDue: "", by: "", at: "2026-01-01" },
      { campaignId: "c", personKey: "b@x.com", result: "followed-up", followUpOwner: "", followUpDue: "", by: "", at: "2026-01-01" },
    ]);
    expect(resultCounts(["a@x.com", "b@x.com", "c@x.com"], m, "c")).toMatchObject({
      "message-sent": 1,
      "followed-up": 1,
      unmarked: 1,
    });
  });
  it("Confirmed (and earlier Attending) people are the ones registered to the event", () => {
    expect(["confirmed", "attending", "message-sent", "no-reply", "declined", "followed-up", "interested", "follow-up"].map(isConfirmedResult))
      .toEqual([true, true, false, false, false, false, false, false]);
  });
  it("registering skips people already on the event by email or full name", () => {
    const out = attendeesToRegister(
      [{ name: "Ann Lee", email: "ann@x.com" }, { name: "Bob Ray", email: "" }, { name: "Cy Do", email: "cy@x.com" }, { name: "Cy Do", email: "cy@x.com" }],
      [{ name: "Someone", email: "ANN@x.com" }, { name: "bob  ray", email: "" }],
    );
    expect(out).toEqual([{ name: "Cy Do", email: "cy@x.com" }]);
  });
  it("adding people never pulls an actioning or closed campaign back to saved", () => {
    expect(["draft", "saved", "actioning", "done", "closed"].map(statusAfterAddingPeople)).toEqual(["saved", "saved", "actioning", "done", "closed"]);
  });
});
