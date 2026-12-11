import { describe, expect, it } from "vitest";
import { signalShareContext } from "./signal-share";
import type { FeedCard } from "./signal-feed";

const card: FeedCard = {
  id: "feed-1", storedId: "saved-1", sourceType: "PortCo News", company: "Example",
  headline: "New product launched", summary: "A new security product.", body: "",
  sourceUrl: "https://example.com/news", segment: "Cybersecurity", segmentBucket: "Cybersecurity",
  initial: "E", sortTs: 0, timeLabel: "Today",
};
const person = { name: "Sam Lee", email: "sam@example.org", company: "Customer", urid: "person-1" };

describe("signal sharing", () => {
  it("seeds only the chosen person and the real signal for reviewed drafting", () => {
    const ctx = signalShareContext(card, person);
    expect(ctx.people).toEqual([{ name: "Sam Lee", email: "sam@example.org" }]);
    expect(ctx.focusCompany).toBe("Customer");
    expect(ctx.text).toContain(card.headline);
    expect(ctx.text).toContain(card.summary);
    expect(ctx.text).toContain(`Article: ${card.sourceUrl}`);
    expect(ctx.portcos).toEqual([]);
  });
  it("does not pass a search results URL off as the original article", () => {
    expect(signalShareContext({ ...card, sourceIsSearch: true }, person).text).not.toContain(card.sourceUrl);
  });
  it("keeps drafts distinct for different signals and recipients", () => {
    const ctx = signalShareContext(card, person);
    expect(signalShareContext({ ...card, storedId: "saved-2" }, person).sourceId).not.toBe(ctx.sourceId);
    expect(signalShareContext(card, { ...person, urid: "person-2" }).sourceId).not.toBe(ctx.sourceId);
  });
});