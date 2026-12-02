import { describe, expect, it } from "vitest";
import { contextPeople, filterUnconfirmedPeople, resolveInContext, resolveTaggedRecipients } from "./action-context-people";
import type { DirectoryPerson } from "./action-people";

const dir: DirectoryPerson[] = [
  { name: "Travis Kelly", email: "travis.kelly@dell.com", company: "Dell", title: "VP Storage", where: "Network" },
  { name: "Travis Brown", email: "travis@acme.com", company: "Acme", title: "CTO", where: "Network" },
  { name: "Sara Lin", email: "sara@dell.com", company: "Dell Technologies", title: "Director", where: "Network" },
  { name: "Maya Chen", email: "maya@glencoco.ai", company: "Glen Coco", title: "CEO", where: "Network" },
  { name: "Raj Patel", email: "raj@glencoco.ai", company: "Glen Coco", title: "VP Sales", where: "Network" },
  { name: "Ann Other", email: "ann@dell.com", company: "Dell", title: "CEO Office", where: "Network" },
  { name: "Katherine Walther", email: "kwalther@trace3.com", company: "Trace3", title: "VP Innovation", where: "Network" },
  { name: "Katherine Lee", email: "klee@otherco.com", company: "OtherCo", title: "Partner", where: "Network" },
  { name: "Troy Cogburn", email: "troy.cogburn@trace3.com", company: "Trace3", title: "CTO", where: "Network" },
  { name: "Tyler Jewell", email: "tyler@akka.io", company: "Akka", title: "CEO", where: "Network" },
  { name: "Said Sabet", email: "said@akka.io", company: "Akka Labs", title: "Advisor", where: "Network" },
];
const ctx = contextPeople(dir, { company: "Glen Coco", stakeholders: "Travis Kelly, Sara Lin, Pat Unknown" });

describe("contextPeople", () => {
  it("links stakeholders by full name and keeps unknown names name-only", () => {
    expect(ctx.filter((p) => p.why === "Dell stakeholder").map((p) => [p.name, p.email])).toEqual([
      ["Travis Kelly", "travis.kelly@dell.com"], ["Sara Lin", "sara@dell.com"], ["Pat Unknown", ""],
    ]);
  });
  it("adds the PortCo's saved contacts", () => {
    expect(ctx.filter((p) => p.why === "PortCo contact").map((p) => p.name)).toEqual(["Maya Chen", "Raj Patel"]);
  });
  it("never pulls every Dell person in as company contacts", () => {
    expect(contextPeople(dir, { company: "Dell" })).toEqual([]);
  });
  it("includes note-tagged contacts, comma-separated action people, and domain-linked PortCo contacts without teammates", () => {
    const noteCtx = contextPeople(dir, {
      taggedPeople: [{ name: "Chris Falloon", email: "" }, { name: "Tyler Jewell, Said Sabet", email: "" }],
      notePeople: [{ email: "kwalther@trace3.com" }, { email: "troy.cogburn@trace3.com" }, { name: "Katherine", email: "" }],
      companies: ["Akka", "Trace3"],
      portcoNames: ["Akka"],
      companyDomains: new Map([["akka", ["akka.io"]]]),
    });
    expect(noteCtx.map((p) => [p.name, p.why])).toEqual([
      ["Tyler Jewell", "Tagged on action"],
      ["Said Sabet", "Tagged on action"],
      ["Katherine Walther", "Tagged on note"],
      ["Troy Cogburn", "Tagged on note"],
    ]);
  });
});

describe("resolveInContext", () => {
  it("a first name resolves to the workstream's stakeholder, not a namesake elsewhere", () => {
    const r = resolveInContext({ phrase: "Travis", name: "Travis" }, dir, ctx);
    expect(r.candidates.map((c) => c.email)).toEqual(["travis.kelly@dell.com"]);
    expect(r.preselected).toEqual(["travis.kelly@dell.com"]);
  });
  it("their CEO resolves to the PortCo CEO", () => {
    const r = resolveInContext({ phrase: "their CEO", company: "Glen Coco", role: "CEO" }, dir, ctx);
    expect(r.preselected).toEqual(["maya@glencoco.ai"]);
  });
  it("'the Dell stakeholders' preselects every linked stakeholder", () => {
    const r = resolveInContext({ phrase: "the Dell stakeholders", company: "Dell" }, dir, ctx);
    expect(r.preselected).toEqual(["travis.kelly@dell.com", "sara@dell.com", "Pat Unknown"]);
  });
  it("Dell people are scoped to the workstream's stakeholders", () => {
    const r = resolveInContext({ phrase: "the Dell folks", company: "Dell" }, dir, ctx);
    expect(r.candidates.map((c) => c.name)).toEqual(["Travis Kelly", "Sara Lin", "Pat Unknown"]);
  });
  it("falls back to the whole directory when nobody on the workstream matches", () => {
    const r = resolveInContext({ phrase: "Ann", name: "Ann Other" }, dir, ctx);
    expect(r.preselected).toEqual(["ann@dell.com"]);
  });
  it("resolves first names against note-tagged contacts instead of asking for full names", () => {
    const noteCtx = contextPeople(dir, {
      notePeople: [{ email: "kwalther@trace3.com" }, { email: "troy.cogburn@trace3.com" }],
      companies: ["Trace3"],
      portcoNames: [],
    });
    const kat = resolveInContext({ phrase: "Katherine", name: "Katherine" }, dir, noteCtx);
    const troy = resolveInContext({ phrase: "Troy", name: "Troy" }, dir, noteCtx);
    expect(kat.preselected).toEqual(["kwalther@trace3.com"]);
    expect(troy.preselected).toEqual(["troy.cogburn@trace3.com"]);
  });
  it("resolves 'them' to people tagged on the note or action", () => {
    const noteCtx = contextPeople(dir, {
      notePeople: [{ email: "kwalther@trace3.com" }, { email: "troy.cogburn@trace3.com" }],
    });
    const r = resolveInContext({ phrase: "them" }, dir, noteCtx);
    expect(r.preselected).toEqual(["kwalther@trace3.com", "troy.cogburn@trace3.com"]);
  });
  it("resolves role without repeating the company when context has the company", () => {
    const r = resolveInContext({ phrase: "the CEO", role: "CEO" }, dir, ctx);
    expect(r.preselected).toEqual(["maya@glencoco.ai"]);
  });
  it("resolves Catherine and Troy using the Trace3 follow-up, including spoken spelling variants", () => {
    const people = contextPeople(dir, { company: "Trace3", companies: ["OtherCo"] });
    expect(resolveInContext({ phrase: "Catherine", name: "Catherine" }, dir, people, "Trace3").preselected).toEqual(["kwalther@trace3.com"]);
    expect(resolveInContext({ phrase: "Troy", name: "Troy" }, dir, people, "Trace3").preselected).toEqual(["troy.cogburn@trace3.com"]);
  });
  it("prefers the follow-up company over a namesake tagged elsewhere in the note", () => {
    const people = contextPeople(dir, { company: "Trace3", notePeople: [{ email: "klee@otherco.com" }] });
    expect(resolveInContext({ phrase: "Katherine", name: "Katherine" }, dir, people, "Trace3").preselected).toEqual(["kwalther@trace3.com"]);
  });
  it("keeps genuine same-company name ambiguity for a focused choice", () => {
    const directory = [...dir, { name: "Catherine Jones", email: "cjones@trace3.com", company: "Trace3", title: "Director", where: "Network" }];
    const people = contextPeople(directory, { company: "Trace3" });
    const result = resolveInContext({ phrase: "Kate", name: "Kate" }, directory, people, "Trace3");
    expect(result.candidates.map((p) => p.name)).toEqual(["Katherine Walther", "Catherine Jones"]);
    expect(result.preselected).toEqual([]);
  });
  it("only proposes named people, not a whole company directory", () => {
    const directory = [...Array.from({ length: 80 }, (_, i) => ({ name: `Person ${i}`, email: `person${i}@trace3.com`, company: "Trace3", title: "Director", where: "Network" })), ...dir];
    const people = contextPeople(directory, { company: "Trace3" });
    const result = resolveInContext({ phrase: "Troy", name: "Troy" }, directory, people, "Trace3");
    expect(result.candidates.map((p) => p.name)).toEqual(["Troy Cogburn"]);
  });
});

describe("resolveTaggedRecipients & filterUnconfirmedPeople", () => {
  it("resolves comma-separated action names to emails and skips teammates", () => {
    const noteCtx = contextPeople(dir, {
      taggedPeople: [{ name: "Chris Falloon, Tyler Jewell, Said Sabet", email: "" }],
      companies: ["Akka"],
    });
    expect(resolveTaggedRecipients([{ name: "Chris Falloon, Tyler Jewell, Said Sabet", email: "" }], dir, noteCtx)).toEqual([
      { name: "Tyler Jewell", email: "tyler@akka.io" },
      { name: "Said Sabet", email: "said@akka.io" },
    ]);
  });
  it("skips re-confirming people who are already in To", () => {
    const noteCtx = contextPeople(dir, { notePeople: [{ email: "kwalther@trace3.com" }, { email: "troy.cogburn@trace3.com" }] });
    const proposals = [
      resolveInContext({ phrase: "Katherine", name: "Katherine" }, dir, noteCtx),
      resolveInContext({ phrase: "Troy", name: "Troy" }, dir, noteCtx),
    ];
    const remaining = filterUnconfirmedPeople(proposals, [{ name: "Katherine Walther", email: "kwalther@trace3.com" }]);
    expect(remaining.map((r) => r.phrase)).toEqual(["Troy"]);
  });
});
