import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";
import {
  appendInteractionRows,
  appendTargetOutreachRows,
  appendTargetRows,
  buildContacts,
  buildPortfolioCompanies,
  buildTargets,
  bulkUpdateTargetFields,
  flagContactsForFollowUp,
  logOpsEvent,
  updateTargetFields,
  type TargetRowInput,
} from "./sheets.server";
import {
  appendMembers,
  deleteCampaign,
  campaignsForPerson,
  listCampaigns,
  listMembers,
  saveCampaign,
  updateMembers,
  listResults,
  appendResults,
} from "./campaigns.server";
import { callGeminiJSON } from "./gemini.server";
import { enrichPerson } from "./apollo.server";
import { uploadDriveFile } from "./drive.server";
import { memberKeyForCandidate, type CampaignMember, type CandidatePerson } from "@/lib/campaigns";
import { statusAfterAddingPeople } from "@/lib/campaign-results";
import { targetKeyOf } from "@/lib/types";

const today = () => new Date().toISOString().slice(0, 10);

export const fetchCampaigns = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return { campaigns: await listCampaigns(), error: "" };
  } catch (e) {
    console.error("fetchCampaigns failed", e);
    return { campaigns: [], error: e instanceof Error ? e.message : "Could not load campaigns" };
  }
});

/** Events dashboard read: event demand and follow-up campaigns from every teammate with their send dates (no people, messages or results). */
export const fetchEventOutreachFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async () => {
    const { campaignTypeOf } = await import("@/lib/campaign-results");
    const { canonicalOwnerName } = await import("@/lib/user-ownership");
    const { latestResults } = await import("@/lib/campaign-results");
    const [all, members, results] = await Promise.all([listCampaigns(), listMembers(), listResults().catch(() => [])]);
    // People whose latest mark is Confirmed ("attending" is the older word for it).
    const confirmed = new Map<string, number>();
    for (const r of latestResults(results).values()) if (r.result === "confirmed" || r.result === "attending") confirmed.set(r.campaignId, (confirmed.get(r.campaignId) ?? 0) + 1);
    const count = new Map<string, number>();
    for (const m of members) count.set(m.campaignId, (count.get(m.campaignId) ?? 0) + 1);
    const campaigns = all.flatMap((c) => {
      const type = campaignTypeOf(c.purpose);
      // Event campaigns by type, plus any other campaign that tags an event (counted as demand).
      if (type !== "Event" && type !== "EventFollowUp" && !c.events.some((n) => n.trim())) return [];
      return [{ id: c.id, name: c.name, kind: type === "EventFollowUp" ? ("Follow-up" as const) : ("Demand" as const), events: c.events, owner: canonicalOwnerName(c.owner || c.createdBy) || "", created: c.created, status: c.status as string, members: count.get(c.id) ?? 0, confirmed: confirmed.get(c.id) ?? 0 }];
    });
    const ids = new Set(campaigns.map((c) => c.id));
    return { campaigns, sends: members.filter((m) => m.sentDate && ids.has(m.campaignId)).map((m) => ({ campaignId: m.campaignId, date: m.sentDate })) };
  });

export const fetchCampaignMembers = createServerFn({ method: "POST" })
  .inputValidator((d: { campaignId: string }) => z.object({ campaignId: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => listMembers(data.campaignId));

export const fetchPersonCampaigns = createServerFn({ method: "POST" })
  .inputValidator((d: { keys: string[] }) => z.object({ keys: z.array(z.string()).max(10) }).parse(d))
  .handler(async ({ data }) => {
    try {
      const rows = await campaignsForPerson(data.keys);
      return rows.map((r) => ({
        id: r.campaign.id,
        name: r.campaign.name,
        purpose: r.campaign.purpose,
        status: r.campaign.status,
        added: r.member.added,
        sentDate: r.member.sentDate,
        result: r.result?.result || "",
        resultBy: r.result?.by || "",
        resultAt: r.result?.at || "",
      }));
    } catch (e) {
      console.error("fetchPersonCampaigns failed", e);
      return [];
    }
  });

export const deleteCampaignFn = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; removeNewProspects: boolean; by?: string }) =>
    z.object({ id: z.string().min(1), removeNewProspects: z.boolean(), by: z.string().max(200).optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    try {
      const r = await deleteCampaign(data.id, data.removeNewProspects);
      await logOpsEvent({
        action: "delete",
        source: "campaign_builder",
        status: "ok",
        summary: `Deleted campaign "${r.name}" (${r.members} memberships, ${r.labelsCleared} labels cleared, ${r.prospectsRemoved} prospects removed)`,
        details: { by: data.by, ...r },
      });
      return { ok: true as const, ...r, error: "" };
    } catch (e) {
      console.error("deleteCampaign failed", e);
      return { ok: false as const, error: e instanceof Error ? e.message : "Could not delete campaign" };
    }
  });

const campaignInput = z.object({
  id: z.string().optional(),
  name: z.string().max(200).optional(),
  purpose: z.string().max(100).optional(),
  events: z.array(z.string().max(300)).max(50).optional(),
  portcos: z.array(z.string().max(200)).max(100).optional(),
  owner: z.string().max(100).optional(),
  channel: z.enum(["email", "linkedin", "both"]).optional(),
  templateSubject: z.string().max(1000).optional(),
  templateBody: z.string().max(20000).optional(),
  status: z.enum(["draft", "saved", "actioning", "done", "closed"]).optional(),
  by: z.string().max(200).optional(),
});

export const saveCampaignFn = createServerFn({ method: "POST" })
  .inputValidator((d: z.infer<typeof campaignInput>) => campaignInput.parse(d))
  .handler(async ({ data }) => {
    const { by, ...rest } = data;
    const res = await saveCampaign(rest, by || "");
    if (res.ok && !data.id) {
      await logOpsEvent({
        action: "edit",
        source: "campaign_builder",
        status: "ok",
        summary: `Created campaign "${res.campaign.name}" (${res.campaign.purpose || "no purpose"})`,
        details: { by },
      });
    }
    return res;
  });

const candidate = z.object({
  name: z.string().max(200),
  email: z.string().max(300),
  title: z.string().max(300),
  company: z.string().max(300),
  linkedin: z.string().max(500),
  location: z.string().max(200).optional(),
  sector: z.string().max(200).optional(),
  origin: z.enum(["network", "prospect", "sumble", "apollo", "upload"]),
  urid: z.string().optional(),
  apolloId: z.string().max(100).optional(),
});

const SOURCE_BY_ORIGIN: Record<string, string> = {
  sumble: "Sumble",
  apollo: "Apollo",
  upload: "CSV Import",
};

// Add people to a campaign. Existing Network/Prospecting records are NOT edited —
// only a membership row is written. People new to Venture Pulse are added to
// Prospecting, tagged with this campaign.
export const addCampaignMembers = createServerFn({ method: "POST" })
  .inputValidator((d: {
    campaignId: string;
    campaignName: string;
    people: CandidatePerson[];
    event?: string;
    portcos?: string[];
    prime?: string;
    by?: string;
  }) =>
    z
      .object({
        campaignId: z.string().min(1),
        campaignName: z.string().min(1).max(200),
        people: z.array(candidate).max(1000),
        event: z.string().max(300).optional(),
        portcos: z.array(z.string()).max(100).optional(),
        prime: z.string().max(50).optional(),
        by: z.string().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const [existingMembers, contacts, targets, campaigns] = await Promise.all([
      listMembers(data.campaignId),
      buildContacts().catch(() => []),
      buildTargets().catch(() => []),
      listCampaigns().catch(() => []),
    ]);
    const memberKeys = new Set(existingMembers.map((m) => m.personKey));
    const contactKeys = new Map<string, string>();
    for (const c of contacts) {
      for (const e of (c.email || "").split(/[,;]/)) {
        const k = e.trim().toLowerCase();
        if (k) contactKeys.set(k, targetKeyOf({ email: k }));
      }
      contactKeys.set(targetKeyOf({ name: c.name, company: c.company }), targetKeyOf(c));
    }
    const targetKeys = new Set(targets.map((t) => targetKeyOf(t)));

    const newMembers: CampaignMember[] = [];
    const newProspects: TargetRowInput[] = [];
    let skipped = 0;
    for (const p of data.people) {
      const key = memberKeyForCandidate(p);
      const nameKey = targetKeyOf({ name: p.name, company: p.company });
      if (memberKeys.has(key)) {
        skipped++;
        continue;
      }
      memberKeys.add(key);
      let kind: CampaignMember["kind"] = p.origin === "network" ? "network" : "prospect";
      const inNetwork = contactKeys.has(key) || contactKeys.has(nameKey);
      const inProspecting = targetKeys.has(key) || targetKeys.has(nameKey);
      if (p.origin !== "network" && p.origin !== "prospect") {
        if (inNetwork) kind = "network";
        else if (!inProspecting) {
          // Masked Apollo last names ("Kh***h") are display-only hints — never saved.
          const [first, ...rest] = p.name.trim().split(/\s+/).filter((t) => !t.includes("*"));
          newProspects.push({
            firstName: first || "",
            lastName: rest.join(" "),
            company: p.company,
            role: p.title,
            linkedin: p.linkedin,
            email: p.email,
            location: p.location || "",
            sector: p.sector || "",
            stage: "Prospecting",
            source: SOURCE_BY_ORIGIN[p.origin] || "Manual Entry",
            researchPurpose: `Campaign: ${data.campaignName}`,
            campaign: data.campaignName,
            event: data.event || "",
            portcoTags: data.portcos || [],
            prime: data.prime || "",
          });
        }
      }
      newMembers.push({
        campaignId: data.campaignId,
        personKey: key,
        kind,
        name: p.name,
        email: p.email,
        title: p.title,
        company: p.company,
        linkedin: p.linkedin,
        added: today(),
        subject: "",
        body: "",
        sentChannel: "",
        sentDate: "",
        followUpOwner: "",
        followUpDue: "",
      });
    }

    if (newProspects.length) await appendTargetRows(newProspects);
    await appendMembers(newMembers);
    // Only a draft becomes "saved"; adding people never pulls an actioning campaign back.
    const status = campaigns.find((c) => c.id === data.campaignId)?.status || "draft";
    const nextStatus = statusAfterAddingPeople(status);
    if (nextStatus !== status) await saveCampaign({ id: data.campaignId, status: "saved" }, data.by || "");
    await logOpsEvent({
      action: "import",
      source: "campaign_builder",
      status: "ok",
      summary: `Campaign "${data.campaignName}": ${newMembers.length} people added (${newProspects.length} new to Prospecting)`,
      records: newMembers.length,
      details: { skipped, newProspects: newProspects.length, by: data.by },
      items: newMembers.map((m) => `${m.name} — ${m.company}`),
    });
    return { added: newMembers.length, newProspects: newProspects.length, skipped };
  });

// ── AI drafting ────────────────────────────────────────────────

async function portcoBlurbs(names: string[]): Promise<string> {
  if (!names.length) return "";
  const all = await buildPortfolioCompanies().catch(() => []);
  return names
    .map((n) => {
      const c = all.find((x) => x.name.trim().toLowerCase() === n.trim().toLowerCase());
      const site = c?.website ? (/^https?:/i.test(c.website) ? c.website : `https://${c.website}`) : "";
      return `- ${n}${site ? ` (${site})` : ""}: ${(c?.description || c?.sector || "").slice(0, 300)}`;
    })
    .join("\n");
}

const draftInput = z.object({
  purpose: z.string().max(100),
  channel: z.enum(["email", "linkedin", "both"]),
  objective: z.string().max(2000),
  keyMessage: z.string().max(4000),
  tone: z.string().max(100),
  length: z.string().max(50),
  events: z.array(z.string()).max(20),
  eventDetails: z.string().max(2000).optional(),
  portcos: z.array(z.string()).max(30),
  ctas: z.array(z.object({ label: z.string().max(200), url: z.string().max(1000) })).max(10),
  senderName: z.string().max(200).optional(),
});

const DRAFT_SYSTEM = `You write concise, warm, professional outreach for Dell Technologies Capital (DTC), a corporate VC.
Write a reusable template using placeholders {{first_name}}, {{title}}, {{company}} where natural.
Include every call-to-action link exactly as given (full URL). When PortCos are listed, include a one-line blurb for each with its website URL.
Never invent facts, numbers, dates or links not provided.
Return JSON: {"subject": string, "body": string, "linkedin": string}. "linkedin" is a short (<= 600 chars) LinkedIn message version. Plain text, no markdown.`;

export const draftCampaignTemplate = createServerFn({ method: "POST" })
  .inputValidator((d: z.infer<typeof draftInput>) => draftInput.parse(d))
  .handler(async ({ data }) => {
    const blurbs = await portcoBlurbs(data.portcos);
    const user = [
      `Campaign purpose: ${data.purpose}`,
      `Channel: ${data.channel}`,
      `Objective: ${data.objective}`,
      `What to say: ${data.keyMessage}`,
      `Tone: ${data.tone}. Length: ${data.length}.`,
      data.events.length ? `Events: ${data.events.join("; ")}` : "",
      data.eventDetails ? `Event details: ${data.eventDetails}` : "",
      blurbs ? `PortCos (name, website, description):\n${blurbs}` : "",
      data.ctas.length
        ? `Calls to action:\n${data.ctas.map((c) => `- ${c.label}: ${c.url}`).join("\n")}`
        : "",
      data.senderName ? `Sign off as: ${data.senderName}, Dell Technologies Capital` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const res = await callGeminiJSON<{ subject?: string; body?: string; linkedin?: string }>(
      DRAFT_SYSTEM,
      user,
      1800,
    );
    if (!res.ok || !res.data) return { ok: false as const, error: res.error || "Draft failed" };
    return {
      ok: true as const,
      subject: res.data.subject || "",
      body: res.data.body || "",
      linkedin: res.data.linkedin || "",
    };
  });

const PERSONALIZE_SYSTEM = `You lightly personalize an outreach template for each recipient.
Keep the template's structure, links, calls to action and sign-off. Add at most one or two sentences of personalization using ONLY the profile facts provided (role, responsibilities, company, employment history). Never invent facts.
Return JSON: {"messages":[{"key": string, "subject": string, "body": string, "linkedin": string}]}, one per recipient, same keys as given.`;

export const personalizeCampaignMessages = createServerFn({ method: "POST" })
  .inputValidator((d: {
    subject: string;
    body: string;
    linkedin: string;
    useApollo: boolean;
    people: Array<{ key: string; name: string; email: string; title: string; company: string; linkedin: string }>;
  }) =>
    z
      .object({
        subject: z.string().max(1000),
        body: z.string().max(20000),
        linkedin: z.string().max(3000),
        useApollo: z.boolean(),
        people: z
          .array(
            z.object({
              key: z.string(),
              name: z.string(),
              email: z.string(),
              title: z.string(),
              company: z.string(),
              linkedin: z.string(),
            }),
          )
          .max(10),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const profiles = await Promise.all(
      data.people.map(async (p) => {
        let history = "";
        let headline = "";
        if (data.useApollo) {
          const [firstName, ...rest] = p.name.split(/\s+/);
          const r = await enrichPerson({
            email: p.email || undefined,
            firstName,
            lastName: rest.join(" "),
            organizationName: p.company,
            linkedinUrl: p.linkedin || undefined,
          }).catch(() => null);
          if (r?.found) {
            history = (r.employmentHistory || [])
              .map((e) => `${e.title} at ${e.company}${e.current ? " (current)" : ""}`)
              .join("; ");
            headline = (r as { headline?: string }).headline || "";
          }
        }
        return `key=${p.key}\nname=${p.name}\ntitle=${p.title}\ncompany=${p.company}${headline ? `\nheadline=${headline}` : ""}${history ? `\nhistory=${history}` : ""}`;
      }),
    );
    const user = `TEMPLATE SUBJECT:\n${data.subject}\n\nTEMPLATE EMAIL BODY:\n${data.body}\n\nTEMPLATE LINKEDIN:\n${data.linkedin}\n\nRECIPIENTS:\n${profiles.join("\n---\n")}`;
    const res = await callGeminiJSON<{
      messages?: Array<{ key: string; subject?: string; body?: string; linkedin?: string }>;
    }>(PERSONALIZE_SYSTEM, user, 900 * data.people.length + 500);
    if (!res.ok || !res.data?.messages) return { ok: false as const, error: res.error || "Personalization failed", messages: [] };
    return { ok: true as const, messages: res.data.messages };
  });

export const saveMemberDrafts = createServerFn({ method: "POST" })
  .inputValidator((d: { campaignId: string; drafts: Array<{ personKey: string; subject: string; body: string }> }) =>
    z
      .object({
        campaignId: z.string().min(1),
        drafts: z
          .array(z.object({ personKey: z.string(), subject: z.string().max(1000), body: z.string().max(20000) }))
          .max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const n = await updateMembers(
      data.campaignId,
      data.drafts.map((d) => ({ personKey: d.personKey, fields: { subject: d.subject, body: d.body } })),
    );
    return { updated: n };
  });

export const uploadCampaignAttachment = createServerFn({ method: "POST" })
  .inputValidator((d: { name: string; mimeType: string; base64: string }) =>
    z
      .object({
        name: z.string().min(1).max(300),
        mimeType: z.string().max(200),
        base64: z.string().max(14_000_000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const doc = await uploadDriveFile({ name: data.name, mimeType: data.mimeType, base64: data.base64 });
    if (!doc) return { ok: false as const, error: "Upload to Google Drive failed." };
    const url = (doc as { webViewLink?: string; url?: string }).webViewLink || (doc as { url?: string }).url || "";
    return { ok: true as const, url, name: doc.name };
  });

// Log one send (email opened / LinkedIn opened) on the person's record.
export const logCampaignSend = createServerFn({ method: "POST" })
  .inputValidator((d: {
    campaignId: string;
    campaignName: string;
    personKey: string;
    kind: "network" | "prospect";
    email: string;
    channel: "email" | "linkedin";
    portcos?: string[];
    by?: string;
  }) =>
    z
      .object({
        campaignId: z.string().min(1),
        campaignName: z.string().min(1),
        personKey: z.string().min(1),
        kind: z.enum(["network", "prospect"]),
        email: z.string(),
        channel: z.enum(["email", "linkedin"]),
        portcos: z.array(z.string()).max(30).optional(),
        by: z.string().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const label = data.channel === "email" ? "email opened" : "LinkedIn message opened";
    const summary = `Campaign: ${data.campaignName} — ${label}${data.by ? ` by ${data.by}` : ""}`;
    if (data.kind === "prospect") {
      await appendTargetOutreachRows([
        {
          targetKey: data.personKey,
          date: today(),
          method: data.channel === "email" ? "Email" : "LinkedIn",
          summary,
          id: crypto.randomUUID(),
          portcos: data.portcos,
        },
      ]);
      await updateTargetFields(data.personKey, { lastContacted: today() }).catch(() => undefined);
    } else if (data.email) {
      await appendInteractionRows([
        { email: data.email, date: today(), summary, type: "email", requiresFollowUp: false, owner: data.by },
      ]);
    }
    await updateMembers(data.campaignId, [
      { personKey: data.personKey, fields: { sentChannel: data.channel, sentDate: today() } },
    ]);
    return { ok: true };
  });

/** Log one opened email that went to several campaign members (per-company or
 *  BCC send) with one batched write per tab, so big sends stay within Sheets quota. */
export const logCampaignSends = createServerFn({ method: "POST" })
  .inputValidator((d: {
    campaignId: string;
    campaignName: string;
    mode: "individual" | "company" | "bcc";
    people: Array<{ personKey: string; kind: "network" | "prospect"; email: string }>;
    portcos?: string[];
    by?: string;
  }) =>
    z
      .object({
        campaignId: z.string().min(1),
        campaignName: z.string().min(1),
        mode: z.enum(["individual", "company", "bcc"]),
        people: z
          .array(z.object({ personKey: z.string().min(1), kind: z.enum(["network", "prospect"]), email: z.string() }))
          .min(1)
          .max(1000),
        portcos: z.array(z.string()).max(30).optional(),
        by: z.string().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const how = data.mode === "bcc" ? " (one email, BCC)" : data.mode === "company" ? " (shared company email)" : "";
    const summary = `Campaign: ${data.campaignName} — email opened${how}${data.by ? ` by ${data.by}` : ""}`;
    const prospects = data.people.filter((p) => p.kind === "prospect");
    const network = data.people.filter((p) => p.kind === "network" && p.email);
    if (prospects.length) {
      await appendTargetOutreachRows(
        prospects.map((p) => ({
          targetKey: p.personKey,
          date: today(),
          method: "Email",
          summary,
          id: crypto.randomUUID(),
          portcos: data.portcos,
        })),
      );
      await bulkUpdateTargetFields(prospects.map((p) => ({ key: p.personKey, fields: { lastContacted: today() } }))).catch(
        () => undefined,
      );
    }
    if (network.length) {
      await appendInteractionRows(
        network.map((p) => ({ email: p.email, date: today(), summary, type: "email" as const, requiresFollowUp: false, owner: data.by })),
      );
    }
    await updateMembers(
      data.campaignId,
      data.people.map((p) => ({ personKey: p.personKey, fields: { sentChannel: "email", sentDate: today() } })),
    );
    return { ok: true, logged: data.people.length };
  });

export const setCampaignFollowUps = createServerFn({ method: "POST" })
  .inputValidator((d: {
    campaignId: string;
    campaignName: string;
    owner: string;
    due: string;
    people: Array<{ personKey: string; kind: "network" | "prospect"; email: string }>;
  }) =>
    z
      .object({
        campaignId: z.string().min(1),
        campaignName: z.string().min(1),
        owner: z.string().min(1).max(100),
        due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        people: z
          .array(z.object({ personKey: z.string(), kind: z.enum(["network", "prospect"]), email: z.string() }))
          .max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    let failed = 0;
    for (const p of data.people.filter((x) => x.kind === "prospect")) {
      try {
        await updateTargetFields(p.personKey, { followUpFlag: "TRUE", followUpDue: data.due });
      } catch {
        failed++;
      }
    }
    const network = data.people.filter((x) => x.kind === "network" && x.email);
    if (network.length) {
      await flagContactsForFollowUp(network.map((n) => n.email));
      await appendInteractionRows(
        network.map((n) => ({
          email: n.email,
          date: today(),
          summary: `Follow up on campaign "${data.campaignName}" by ${data.due} (owner: ${data.owner})`,
          type: "follow-up" as const,
          requiresFollowUp: true,
          followUpDue: data.due,
          owner: data.owner,
        })),
      );
    }
    await updateMembers(
      data.campaignId,
      data.people.map((p) => ({ personKey: p.personKey, fields: { followUpOwner: data.owner, followUpDue: data.due } })),
    );
    await logOpsEvent({
      action: "edit",
      source: "campaign_builder",
      status: failed ? "warning" : "ok",
      summary: `Campaign "${data.campaignName}": follow-ups set for ${data.people.length} people (${data.owner}, due ${data.due})`,
      records: data.people.length,
      details: { failed },
    });
    return { set: data.people.length - failed, failed };
  });

export const finishCampaign = createServerFn({ method: "POST" })
  .inputValidator((d: { campaignId: string; by?: string }) =>
    z.object({ campaignId: z.string().min(1), by: z.string().optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    // Sent = actioning: results stay open until the owner closes the campaign.
    const res = await saveCampaign({ id: data.campaignId, status: "actioning" }, data.by || "");
    if (res.ok) {
      const members = await listMembers(data.campaignId);
      const sent = members.filter((m) => m.sentDate).length;
      const fu = members.filter((m) => m.followUpDue).length;
      await logOpsEvent({
        action: "edit",
        source: "campaign_builder",
        status: "ok",
        summary: `Campaign "${res.campaign.name}" actioned: ${members.length} people, ${sent} messages opened, ${fu} follow-ups`,
        records: members.length,
        details: { by: data.by },
      });
    }
    return res;
  });

// ── Results (step 6) and closing ─────────────────────────────

const resultEnum = z.enum(["message-sent", "no-reply", "declined", "followed-up", "confirmed", "interested", "attending", "follow-up", ""]);

export const fetchCampaignResults = createServerFn({ method: "POST" })
  .inputValidator((d: { campaignId: string }) => z.object({ campaignId: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const { latestResults } = await import("@/lib/campaign-results");
    return [...latestResults(await listResults(data.campaignId)).values()];
  });

/** Only the owner (or creator) may change results. */
async function assertOwner(campaignId: string, by: string) {
  const { canonicalOwnerName } = await import("@/lib/user-ownership");
  const c = (await listCampaigns()).find((x) => x.id === campaignId);
  if (!c) throw new Error("Campaign not found.");
  const me = canonicalOwnerName(by);
  const ok = (c.owner && canonicalOwnerName(c.owner) === me) || (c.createdBy && canonicalOwnerName(c.createdBy) === me);
  if (!ok) throw new Error("Only the campaign owner can change results.");
  return c;
}

export const saveCampaignResults = createServerFn({ method: "POST" })
  .inputValidator((d: { campaignId: string; by: string; marks: Array<{ personKey: string; result: string; followUpOwner?: string; followUpDue?: string }> }) =>
    z
      .object({
        campaignId: z.string().min(1),
        by: z.string().min(1).max(200),
        marks: z
          .array(z.object({ personKey: z.string().min(1).max(300), result: resultEnum, followUpOwner: z.string().max(100).optional(), followUpDue: z.string().max(10).optional() }))
          .max(2000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await assertOwner(data.campaignId, data.by);
    const { latestResults } = await import("@/lib/campaign-results");
    const { canonicalOwnerName } = await import("@/lib/user-ownership");
    const current = latestResults(await listResults(data.campaignId));
    const at = new Date().toISOString();
    const rows = data.marks
      .filter((m) => {
        const prev = current.get(`${data.campaignId}|${m.personKey.toLowerCase()}`);
        return (prev?.result || "") !== m.result || (prev?.followUpDue || "") !== (m.followUpDue || "") || (prev?.followUpOwner || "") !== (m.followUpOwner || "");
      })
      .map((m) => ({ campaignId: data.campaignId, personKey: m.personKey.toLowerCase(), result: m.result as never, followUpOwner: m.followUpOwner || "", followUpDue: m.followUpDue || "", by: canonicalOwnerName(data.by), at }));
    await appendResults(rows);
    return { saved: rows.length };
  });

export const closeCampaign = createServerFn({ method: "POST" })
  .inputValidator((d: { campaignId: string; by: string; eventName?: string }) =>
    z.object({ campaignId: z.string().min(1), by: z.string().min(1).max(200), eventName: z.string().max(300).optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    const { withDeadline } = await import("./request-deadline.server");
    return withDeadline("closeCampaign", 55_000, async (step) => {
      step("checking owner");
      const camp = await assertOwner(data.campaignId, data.by);
      const { latestResults, attendeesToRegister, isConfirmedResult } = await import("@/lib/campaign-results");
      const { canonicalOwnerName } = await import("@/lib/user-ownership");
      step("reading members and results");
      const [members, results] = await Promise.all([listMembers(data.campaignId), listResults(data.campaignId)]);
      const latest = latestResults(results);
      const at = new Date().toISOString();
      const unmarked = members.filter((m) => !latest.get(`${data.campaignId}|${m.personKey}`)?.result);
      step("recording no-replies");
      await appendResults(unmarked.map((m) => ({ campaignId: data.campaignId, personKey: m.personKey, result: "no-reply" as const, followUpOwner: "", followUpDue: "", by: canonicalOwnerName(data.by), at })));
      const yes = members.filter((m) => isConfirmedResult(latest.get(`${data.campaignId}|${m.personKey}`)?.result));
      let registered = 0;
      let skipped = 0;
      let eventMissing = false;
      const evName = (data.eventName || camp.events[0] || "").trim();
      if (yes.length && evName) {
        step("registering attendees");
        const { readPlannerEvents, readAttendees, addAttendees } = await import("./event-planner.server");
        const ev = (await readPlannerEvents(true)).find((e) => e.name.trim().toLowerCase() === evName.toLowerCase());
        if (!ev) eventMissing = true;
        else {
          const existing = (await readAttendees()).filter((a) => a.eventUrid === ev.urid);
          const todo = attendeesToRegister(yes.map((m) => ({ name: m.name, email: m.email })), existing);
          skipped = yes.length - todo.length;
          const kindOf = new Map(yes.map((m) => [m.name, m.kind]));
          registered = await addAttendees(
            todo.map((p) => ({ eventUrid: ev.urid, name: p.name, email: p.email, kind: kindOf.get(p.name) === "network" ? "Network" : "Prospect", status: "Registered", date: at.slice(0, 10) })),
          );
        }
      }
      step("closing");
      const res = await saveCampaign({ id: data.campaignId, status: "closed" }, data.by);
      await logOpsEvent({
        action: "edit",
        source: "campaign_builder",
        status: eventMissing ? "warning" : "ok",
        summary: `Campaign "${camp.name}" closed: ${yes.length} confirmed (${registered} registered, ${skipped} already on event), ${unmarked.length} marked no reply`,
        records: members.length,
        details: { by: data.by, event: evName, eventMissing },
      });
      return { ok: res.ok, attending: yes.length, registered, skipped, noReply: unmarked.length, eventMissing, event: evName };
    });
  });
