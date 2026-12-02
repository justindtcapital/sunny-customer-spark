import { describe, expect, it } from "vitest";
import { searchPeople, sortPeopleByName, type CandidatePerson, type NameSort } from "../src/lib/campaigns";

const p = (name: string, extra: Partial<CandidatePerson> = {}): CandidatePerson => ({
  name,
  email: "",
  company: "Acme",
  title: "",
  linkedin: "",
  origin: "upload",
  ...extra,
});

const list = [p("Zoe Adams"), p("ada Lovelace"), p("Bob Ray"), p("")];

describe("campaign name search", () => {
  it("matches names partially, ignoring case", () => {
    expect(searchPeople(list, "ada").map((x) => x.name)).toEqual(["Zoe Adams", "ada Lovelace"]);
  });
  it("returns every name when the query is empty or only spaces", () => {
    expect(searchPeople(list, "")).toHaveLength(4);
    expect(searchPeople(list, "   ")).toHaveLength(4);
  });
  it("keeps searching the extra fields a list already searches", () => {
    const withCo = [p("Ann Lee", { company: "Ada Ventures" }), p("Bob Ray", { company: "Acme" })];
    expect(searchPeople(withCo, "ada", (x) => `${x.company} ${x.title}`).map((x) => x.name)).toEqual(["Ann Lee"]);
    expect(searchPeople(withCo, "ann", (x) => `${x.company} ${x.title}`).map((x) => x.name)).toEqual(["Ann Lee"]);
  });
});

describe("campaign name sorting", () => {
  it("orders A–Z ignoring case, with blank names last", () => {
    expect(sortPeopleByName(list, "az").map((x) => x.name)).toEqual(["ada Lovelace", "Bob Ray", "Zoe Adams", ""]);
  });
  it("orders Z–A with blank names still last", () => {
    expect(sortPeopleByName(list, "za").map((x) => x.name)).toEqual(["Zoe Adams", "Bob Ray", "ada Lovelace", ""]);
  });
  it("does not mutate the list it is given", () => {
    const src = [p("Zoe"), p("Ann")];
    sortPeopleByName(src, "az");
    expect(src.map((x) => x.name)).toEqual(["Zoe", "Ann"]);
  });
});

describe("search and sort together", () => {
  const run = (people: CandidatePerson[], q: string, sort: NameSort) =>
    sortPeopleByName(searchPeople(people, q), sort);
  it("sorts the matched names A–Z", () => {
    expect(run(list, "a", "az").map((x) => x.name)).toEqual(["ada Lovelace", "Bob Ray", "Zoe Adams"]);
  });
  it("flips the matched names for Z–A", () => {
    expect(run(list, "a", "za").map((x) => x.name)).toEqual(["Zoe Adams", "Bob Ray", "ada Lovelace"]);
  });
});
