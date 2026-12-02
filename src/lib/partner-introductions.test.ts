import { describe, expect, it } from "vitest";
import { partnerIntroductions, reviewLinksPartner, type IntroductionRecord, type IntroductionReview } from "./partner-introductions";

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