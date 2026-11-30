import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => ({ createServerOnlyFn: <T>(fn: T) => fn }));
import { confirmedCompanySignals } from "./signal-company.server";
import type { SignalCompany } from "@/lib/signal-company";

const portfolio: SignalCompany[] = [
  { name: "Savant", website: "https://savantlabs.io" },
  { name: "Netskope", website: "https://netskope.com", asanaFields: { "Company Stage": "Exited" } },
  { name: "Mirantis", website: "https://mirantis.com", asanaFields: { "DTC Priority": "Exited" } },
];
afterEach(() => vi.unstubAllGlobals());

describe("shared Signals company gate", () => {
  it("hides the existing Savant Wealth Management record and both exited PortCos", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('<article>Savant Wealth Management ranks second <a href="https://savantwealth.com">Savant</a></article>', { headers: { "content-type": "text/html" } })));
    const stories = [
      { company: "Savant", sourceUrl: "https://savantwealth.com/savant-views-news/press-room/" },
      { company: "Netskope", sourceUrl: "https://netskope.com/news" },
      { company: "Mirantis", sourceUrl: "https://mirantis.com/news" },
    ];
    expect(await confirmedCompanySignals(stories, portfolio)).toEqual([]);
  });
  it("retains verified first-party and corroborated external articles without changing rows", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('<article>Savant Labs launches analytics automation. <a href="https://savantlabs.io">Savant Labs</a></article>', { headers: { "content-type": "text/html" } })));
    const stories = [
      { company: "Savant", sourceUrl: "https://savantlabs.io/blog/launch" },
      { company: "Savant", sourceUrl: "https://publisher.example.com/corroborated-launch" },
    ];
    expect(await confirmedCompanySignals(stories, portfolio)).toEqual(stories);
  });
  it("hides unreadable third-party articles instead of falling back to a name match", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Forbidden", { status: 403 })));
    expect(await confirmedCompanySignals([{ company: "Savant", sourceUrl: "https://publisher.example.com/unreadable-savant" }], portfolio)).toEqual([]);
  });
  it("refuses private destinations, including redirects, while checking company identity", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } }));
    vi.stubGlobal("fetch", fetcher);
    expect(await confirmedCompanySignals([
      { company: "Savant", sourceUrl: "http://127.0.0.1/secret" },
      { company: "Savant", sourceUrl: "https://publisher.example.com/private-redirect" },
    ], portfolio)).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});