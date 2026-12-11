// Signals page server functions. Reads are team-only like other CRM data;
// writes (add, send to news@) require verified team sign-in.
import { createServerFn } from "@tanstack/react-start";
import { requireTeamAuth } from "./team-auth";
import type { SignalNewsKind } from "@/lib/signals-page";

export const fetchSignalsFeed = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async () => {
    const { loadSignalsFeed } = await import("./signals.server");
    return loadSignalsFeed();
  });

const kindOf = (k: unknown): SignalNewsKind => (k === "PortCo" ? "PortCo" : "Industry");
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const sendSignalToNewsFn = createServerFn({ method: "POST" })
  .inputValidator((d: { id?: string; kind: SignalNewsKind; company?: string; headline: string; summary?: string; sourceUrl?: string }) => {
    const headline = str(d?.headline, 300);
    if (!headline) throw new Error("A headline is required.");
    return { id: str(d.id, 60) || undefined, kind: kindOf(d.kind), company: str(d.company, 200), headline, summary: str(d.summary, 4000), sourceUrl: str(d.sourceUrl, 2000) };
  })
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { sendSignalToNews } = await import("./signals.server");
    return sendSignalToNews(data, context.teamEmail);
  });

/** Resolve one explicitly selected external person for a reviewed V.I.C. draft; never saves a contact. */
export const resolveSignalRecipientFn = createServerFn({ method: "POST" })
  .inputValidator((d: { name: string; company: string; apolloId?: string; linkedinUrl?: string }) => ({
    name: str(d?.name, 200),
    company: str(d?.company, 200),
    apolloId: str(d?.apolloId, 100) || undefined,
    linkedinUrl: str(d?.linkedinUrl, 2000) || undefined,
  }))
  .middleware([requireTeamAuth])
  .handler(async ({ data }) => {
    if (!data.apolloId && !data.name) throw new Error("Choose a person first.");
    const { enrichPerson } = await import("./apollo.server");
    const parts = data.name.trim().split(/\s+/);
    const result = await enrichPerson({
      ...(data.apolloId ? { id: data.apolloId } : {}),
      ...(parts[0] ? { firstName: parts[0] } : {}),
      ...(parts.length > 1 ? { lastName: parts.slice(1).join(" ") } : {}),
      ...(data.company ? { organizationName: data.company } : {}),
      ...(data.linkedinUrl ? { linkedinUrl: data.linkedinUrl } : {}),
    });
    if (!result.found || !result.email) {
      return { found: false as const, error: "No email address is available for this person. Try another result." };
    }
    return {
      found: true as const,
      recipient: {
        name: (result.name || data.name).trim(),
        email: result.email.trim().toLowerCase(),
        company: (result.company || data.company).trim(),
      },
    };
  });

export const addSignalFn = createServerFn({ method: "POST" })
  .inputValidator((d: { kind: SignalNewsKind; company?: string; url?: string; headline?: string; text?: string; sendToNews?: boolean }) => ({
    kind: kindOf(d?.kind),
    company: str(d?.company, 200),
    url: str(d?.url, 2000),
    headline: str(d?.headline, 300),
    text: str(d?.text, 6000),
    sendToNews: d?.sendToNews === true,
  }))
  .middleware([requireTeamAuth])
  .handler(async ({ data, context }) => {
    const { addManualSignal } = await import("./signals.server");
    return addManualSignal(data, context.teamEmail);
  });

/** On-demand "V.I.C. suggests" for one signal: fitting PortCos and people who'd care. Read-only. */
export const suggestSignalMatchesFn = createServerFn({ method: "POST" })
  .inputValidator((d: { company?: string; headline: string; summary?: string; body?: string; sourceType?: string; sourceUrl?: string }) => {
    const headline = str(d?.headline, 300);
    if (!headline) throw new Error("A headline is required.");
    return {
      company: str(d.company, 200), headline, summary: str(d.summary, 4000), body: str(d.body, 6000),
      sourceType: str(d.sourceType, 60), sourceUrl: str(d.sourceUrl, 2000),
    };
  })
  .middleware([requireTeamAuth])
  .handler(async ({ data }) => {
    const { suggestSignalMatches } = await import("./signal-match.server");
    return suggestSignalMatches(data);
  });
