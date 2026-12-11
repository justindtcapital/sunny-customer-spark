import { describe, expect, it } from "vitest";
import { attendeesMatching, planProfileLinks, profileLinkType } from "./attendee-profile-links";

const events = [{ urid: "e1", name: "RSA Dinner", start: "2026-04-28" }, { urid: "e2", name: "Other", start: "2026-05-01" }];
const dir = [
  { urid: "u1", name: "Pat Lee", email: "pat@x.com" },
  { urid: "u2", name: "Sam Roe", email: "" },
  { urid: "u3", name: "Alex Kim", email: "alex@a.com" },
  { urid: "u4", name: "Alex Kim", email: "alex@b.com" },
];
const att = (name: string, email: string, status: string, eventUrid = "e1") => ({ eventUrid, name, email, status });

describe("profile links from event attendance", () => {
  it("Attended shows as attended; Invited and Registered never do", () => {
    expect(profileLinkType("Attended")).toBe("attended");
    expect(profileLinkType("Invited")).toBe("invited");
    expect(profileLinkType("Registered")).toBe("invited");
    expect(profileLinkType("Declined")).toBeNull();
    const r = planProfileLinks([att("Pat Lee", "pat@x.com", "Registered")], events, dir);
    expect(r.links).toEqual([{ urid: "u1", email: "pat@x.com", personName: "Pat Lee", eventUrid: "e1", eventName: "RSA Dinner", type: "invited", date: "2026-04-28" }]);
  });

  it("gives one link per person and event, attended winning", () => {
    const r = planProfileLinks([att("Pat Lee", "pat@x.com", "Invited"), att("Pat", "PAT@x.com", "Attended")], events, dir);
    expect(r.links).toHaveLength(1);
    expect(r.links[0]?.type).toBe("attended");
  });

  it("links a person without email only on a unique full name", () => {
    const r = planProfileLinks([att("sam  roe", "", "Attended"), att("Alex Kim", "", "Attended"), att("Nobody Here", "", "Attended")], events, dir);
    expect(r.links.map((l) => l.urid)).toEqual(["u2"]);
    expect(r.unlinked.map((u) => u.reason)).toEqual(["ambiguous", "not-found"]);
  });

  it("does not fall back to the name when the email is unknown", () => {
    const r = planProfileLinks([att("Pat Lee", "other@y.com", "Attended")], events, dir);
    expect(r.links).toHaveLength(0);
    expect(r.unlinked[0]?.reason).toBe("not-found");
  });

  it("uses the status saved on the event for the people just added", () => {
    const tracker = [att("Pat Lee", "pat@x.com", "Attended"), att("Pat Lee", "pat@x.com", "Invited", "e2"), att("Sam Roe", "", "Invited")];
    const picked = attendeesMatching(tracker, [{ eventUrid: "e1", name: "Pat Lee", email: "pat@x.com" }]);
    expect(picked).toEqual([tracker[0]]);
  });
});
