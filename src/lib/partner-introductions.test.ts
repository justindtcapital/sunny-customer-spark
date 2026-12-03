import { describe, expect, it } from "vitest";
import { partnerConnections, partnerRecords, partnerIntroductions, reviewLinksPartner, type IntroductionRecord, type IntroductionReview } from "./partner-introductions";

const person = { name: "Troy Cogburn", email: "troy@trace3.com", urid: "troy" };
const record: IntroductionRecord = { recordId: "note", date: "2026-06-01", title: "Introduction made", summary: "Introduced Entro to Troy", portco: "Entro", participants: "Troy Cogburn", sourceUrl: "https://example.org/note", textRef: "" };
const review: IntroductionReview = { contacts: [person.email] };
const base = { name: "Trace3", contacts: [person], companyNames: ["Entro", "Daybreak"], introRows: [] as string[][], records: [record], reviews: new Map([["note", review]]), activities: [] };
const header = ["Contact URID", "Contact Email", "PortCo Name", "Date", "Engagement Source"];

describe("partner introduction summary", () => {
  it("includes introductions tagged to a partner contact without a partner tag", () => {
    expect(partnerIntroductions(base)[0]).toMatchObject({ company: "Entro", people: ["Troy Cogburn"], firstIntroduced: "2026-06-01" });
  });
  it("deduplicates companies and finds the earliest date across notes and saved intros", () => {
    const rows = [header, ["troy", person.email, "Entro", "5/1/2026", "direct introduction"], ["troy", person.email, "Entro", "7/1/2026", "direct introduction"]];
    expect(partnerIntroductions({ ...base, introRows: rows })).toHaveLength(1);
    expect(partnerIntroductions({ ...base, introRows: rows })[0]?.firstIntroduced).toBe("2026-05-01");
  });
  it("does not turn planned intros or ordinary BD activity into introductions", () => {
    for (const text of ["Please introduce Entro", "Will introduce Entro", "Introduction requested", "Discussed Entro", "Not yet introduced Entro"]) {
      expect(partnerIntroductions({ ...base, records: [{ ...record, title: text, summary: text }] })).toEqual([]);
    }
  });
  it("does not count event exposure as an introduction", () => {
    expect(partnerIntroductions({ ...base, records: [], introRows: [header, ["troy", person.email, "Entro", "2026-01-01", "event exposure"]] })).toEqual([]);
  });
  it("keeps undated legacy introductions with an unknown date", () => {
    const result = partnerIntroductions({ ...base, records: [], introRows: [header, ["troy", person.email, "Entro", "", ""]] });
    expect(result[0]?.firstIntroduced).toBe("");
    expect(result[0]?.company).toBe("Entro");
  });
  it("excludes skipped, unreviewed and unrelated partner records", () => {
    for (const reviews of [new Map(), new Map([["note", { status: "skipped", partners: ["Trace3"] }]]), new Map([["note", { partners: ["WWT"] }]])]) {
      expect(partnerIntroductions({ ...base, reviews })).toEqual([]);
    }
  });
  it("uses concrete harvested intros and their company-specific recipient evidence", () => {
    const activities = [{ activityId: "a", recordId: "note", type: "intro", title: "Entro introduction", summary: "", date: "2026-04-01", portco: "Entro", person: person.email, sourceUrl: record.sourceUrl }];
    expect(partnerIntroductions({ ...base, records: [{ ...record, portco: "Entro, Daybreak" }], activities })[0]?.company).toBe("Entro");
  });
  it("does not guess company associations from multi-company notes", () => {
    expect(partnerIntroductions({ ...base, records: [{ ...record, portco: "Entro, Daybreak" }] })).toEqual([]);
  });
  it("matches known portfolio names only and leaves source inputs unchanged", () => {
    const before = JSON.stringify(base.records);
    expect(partnerIntroductions({ ...base, companyNames: ["Daybreak"] })).toEqual([]);
    expect(JSON.stringify(base.records)).toBe(before);
  });
  it("links activity via contact tags or per-step partner tags", () => {
    expect(reviewLinksPartner({ contacts: ["TROY@TRACE3.COM"] }, "Trace3", [person])).toBe(true);
    expect(reviewLinksPartner({ nextSteps: [{ partner: "Trace3" }] }, "Trace3", [])).toBe(true);
    expect(reviewLinksPartner({ contacts: ["other@wwt.com"] }, "Trace3", [person])).toBe(false);
  });
});

describe("partner connections index", () => {
  const vince = { name: "Vince Ippolito", email: "vippolito@redesign-group.com", urid: "vince" };
  const email = { ...record, recordId: "email", title: "Align Redesign Group with Misa Labs / Tetrate / Cequence / Singulr", summary: "Proposing portfolio alignment", portco: "" };
  const note = { ...record, recordId: "call", title: "Vince at Redesign Group", summary: "Discussed MavenAGI partner model", portco: "" };
  const input = { ...base, name: "Redesign Group", contacts: [vince], companyNames: ["Sycamore", "Singulr", "Tetrate", "Cequence", "MisaLabs", "Maven AGI"], records: [email, note], reviews: new Map<string, IntroductionReview>([
    ["email", { contacts: [vince.email], status: "confirmed" }],
    ["call", { partners: ["Redesign Group"], contacts: [vince.email], nextSteps: [{ action: "Intro Sycamore to redesign", portco: "Sycamore", partner: "Redesign Group" }, { action: "Intro Singulr to Redesign", portco: "Singulr", partner: "Redesign Group" }] }],
  ]) };
  it("captures all companies in the Redesign Group multi-company email without inventing introductions", () => {
    const rows = partnerConnections({ ...input, records: [email] });
    expect(rows.map((r) => r.company)).toEqual(["Cequence", "MisaLabs", "Singulr", "Tetrate"]);
    expect(rows.every((r) => r.degree === "Mentioned")).toBe(true);
  });
  it("includes Sycamore and Singulr as planned introductions from reviewed next steps", () => {
    const rows = partnerConnections(input);
    expect(rows.find((r) => r.company === "Sycamore")?.degree).toBe("Planned introduction");
    expect(rows.find((r) => r.company === "Singulr")?.degree).toBe("Planned introduction");
    expect(rows.find((r) => r.company === "Maven AGI")?.degree).toBe("Mentioned");
  });
  it("keeps sources unique per company and retains first/latest dates", () => {
    const rows = partnerConnections({ ...input, records: [email, { ...note, date: "2026-07-01", portco: "Singulr" }] });
    expect(rows.find((r) => r.company === "Singulr")).toMatchObject({ firstConnected: "2026-06-01", lastConnected: "2026-07-01" });
    expect(rows.find((r) => r.company === "Singulr")?.evidence).toHaveLength(2);
  });
  it("never links unknown, partial or ambiguous company names", () => {
    expect(partnerConnections({ ...input, records: [{ ...email, title: "Tetrated and Sequence and MESA", summary: "", portco: "" }] })).toEqual([]);
    expect(partnerConnections({ ...input, companyNames: ["Misa Labs", "MisaLabs"], records: [email] })).toEqual([]);
  });
  it("excludes skipped, unreviewed and unrelated partner records from connections and activity", () => {
    for (const reviews of [new Map(), new Map([["email", { status: "skipped", partners: ["Redesign Group"] }]]), new Map([["email", { partners: ["Trace3"] }]])]) {
      expect(partnerConnections({ ...input, reviews })).toEqual([]);
      expect(partnerRecords(input.records, reviews, input.name, input.contacts)).toEqual([]);
    }
  });
  it("preserves confirmed legacy intros separately from mentions without mutating records", () => {
    const before = JSON.stringify(input);
    const rows = partnerConnections({ ...input, introRows: [header, [vince.urid, vince.email, "MisaLabs", "2026-05-01", "direct introduction"]] });
    expect(rows.find((r) => r.company === "MisaLabs")?.degree).toBe("Introduction recorded");
    expect(JSON.stringify(input)).toBe(before);
    expect(partnerRecords(input.records, input.reviews, input.name, input.contacts)).toHaveLength(2);
  });
  it("does not spread a company-specific update across multi-company tags or use reminder deadlines as interaction dates", () => {
    const activities = [
      { activityId: "update", recordId: "call", type: "status update", title: "MavenAGI model", summary: "", portco: "Maven AGI, Sycamore, Singulr", person: "", date: note.date, sourceUrl: "" },
      { activityId: "reminder", recordId: "call", type: "follow-up", title: "Intro Sycamore", summary: "", portco: "Sycamore", person: "", date: "2027-01-01", sourceUrl: "" },
    ];
    const rows = partnerConnections({ ...input, activities });
    expect(rows.find((r) => r.company === "Maven AGI")?.degree).toBe("Activity");
    expect(rows.find((r) => r.company === "Sycamore")).toMatchObject({ degree: "Planned introduction", lastConnected: note.date });
    expect(rows.find((r) => r.company === "Singulr")?.degree).toBe("Planned introduction");
  });
});