// V.I.C. drafts of Dell-facing engagement notes for the Dell Leverage Dashboard. Server-only.
// Internal workstream notes and status history are background for the model; the draft is
// sanitized so internal priorities, ROI, investment and ownership never appear, and it is only
// ever returned to the person reviewing it — saving goes through the normal workstream save.
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
import { createLovableAiGatewayRunIdFetch } from "./morning-brief-run-id.server";

const Schema = z.object({ notes: z.array(z.object({ n: z.number().int(), current: z.string(), next: z.string(), asks: z.array(z.string()) })) });

const SYSTEM = [
  "You are V.I.C., writing short engagement notes for a dashboard that is shown to Dell in a quarterly business review.",
  "For each numbered workstream return two parts.",
  "current: 1-2 plain sentences (max 45 words) summarizing where the engagement with Dell stands — what has happened and who at Dell is involved.",
  "next: one short sentence (max 25 words) with the next concrete step or what help is needed from Dell; do not prefix it with 'Next steps'.",
  "Use only facts given. Write neutrally and professionally, as something Dell may read.",
  "Lead with concrete facts from the background notes and status changes; do not just restate the status labels, and never contradict them.",
  "Never mention internal priorities, ROI, rankings, investment amounts, ownership, valuations, internal opinions of people, or how important the work is to us.",
  "asks: 0-3 short, specific requests we could make of Dell leaders to move this forward (max 20 words each), e.g. an introduction to the right Dell stakeholder when none is named, a decision, a sponsor, or a next meeting. Phrase them as asks of Dell, not tasks for us.",
  "If there is too little information, state the current status in current and write 'Being defined.' in next.",
].join(" ");

const g = (s: string | undefined) => (s || "").replace(/\s+/g, " ").trim();

export async function draftDellEngagementNotes(gids: string[]): Promise<{ notes: Record<string, string>; asks: Record<string, string[]> }> {
  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) throw new Error("V.I.C. isn't connected right now.");
  const { readWorkstreams, CHANGE_LOG_TAB } = await import("./portco-store.server");
  const { fetchSheetTabIfExists } = await import("./sheets.server");
  const { statusChangesFromLog, composeDellNote, sanitizeDellAsks } = await import("@/lib/dell-leverage");
  const [all, log] = await Promise.all([readWorkstreams(), fetchSheetTabIfExists(CHANGE_LOG_TAB).catch(() => null)]);
  const want = new Set(gids);
  const items = all.filter((w) => want.has(w.gid));
  if (!items.length) return { notes: {}, asks: {} };
  const changes = log ? statusChangesFromLog(log) : [];
  const lines = items.map((w, i) => {
    const history = changes.filter((c) => c.recordId === w.gid).slice(-5).map((c) => `${c.at.slice(0, 10)} ${c.field}: ${c.before || "none"} → ${c.after || "none"}`);
    return [
      `${i + 1}. Company: ${g(w.company)} | Workstream: ${g(w.name)}`,
      `Sell-In Status: ${g(w.sellInStatus) || "none"} | Sell With Dell Status: ${g(w.maturity) || "none"} | Work status: ${g(w.workstreamStatus) || "none"}`,
      `Dell BU: ${g(w.dellTargets) || "not set"} | Dell stakeholders: ${g(w.dellStakeholders) || "none named"} | Dell products: ${g(w.fields["Dell Products Aligned"]) || "none"}`,
      history.length ? `Recent status changes: ${history.join("; ")}` : "",
      `Background notes: ${g(w.notes).slice(0, 1500) || "none"}`,
    ].filter(Boolean).join("\n");
  });
  const runId = createLovableAiGatewayRunIdFetch();
  const provider = createOpenAI({ baseURL: "https://ai.gateway.lovable.dev/v1", apiKey, headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" }, fetch: runId.fetch });
  const res = await generateText({
    model: provider.responses("openai/gpt-6-astra"),
    system: SYSTEM,
    prompt: lines.join("\n\n"),
    output: Output.object({ schema: Schema }),
    providerOptions: { openai: { store: false } },
  });
  const notes: Record<string, string> = {};
  const asks: Record<string, string[]> = {};
  for (const { n, current, next, asks: suggested } of (res.output as z.infer<typeof Schema>).notes) {
    const w = items[n - 1];
    if (!w) continue;
    const clean = composeDellNote(current, next);
    if (clean) notes[w.gid] = clean;
    const a = sanitizeDellAsks(suggested || []);
    if (a.length) asks[w.gid] = a;
  }
  return { notes, asks };
}

const PastSummarySchema = z.object({
  positive: z.array(z.string()),
  concerning: z.array(z.string()),
});

const NextSummarySchema = z.object({
  watch: z.array(z.string()),
  concerning: z.array(z.string()),
});

const QUARTER_SYSTEM_PAST = [
  "You are V.I.C., writing a concise retrospective quarterly summary for a Dell Technologies quarterly business review (QBR).",
  "Return two short bullet lists based only on the workstream movement, notes, asks, and statuses provided.",
  "positive: 2-5 crisp bullets (max 22 words each) highlighting major wins — new contracts, new deployments, stage advances, live growth, or new active engagements.",
  "concerning: 1-4 crisp bullets (max 22 words each) highlighting stalls, slips, closed/dropped motions, or engagements missing a Dell sponsor. Concerns only — do not include requests or asks of Dell.",
  "Name the portfolio company first in each bullet (e.g. 'Redis — advanced to Engaged / Progressing with Dell IT.').",
  "Write neutrally and professionally so the page can be shared with Dell.",
  "Never mention internal priorities, ROI, rankings, investment amounts, ownership, valuations, or internal opinions of people.",
  "Do not invent facts or dates not in the input. If a list has nothing concrete, return an empty array.",
].join(" ");

const QUARTER_SYSTEM_NEXT = [
  "You are V.I.C., writing a concise forward-looking quarterly summary for a Dell Technologies quarterly business review (QBR).",
  "Return two short bullet lists based only on the active workstreams, Dell-facing notes, asks, and statuses provided.",
  "watch: 2-5 crisp bullets (max 22 words each) highlighting things to watch next quarter — upcoming pilots, contract renewals, key decisions, joint launches, or high-momentum engagements.",
  "concerning: 1-4 crisp bullets (max 22 words each) phrased as asks of Dell for next quarter — an introduction to the right Dell stakeholder, a decision, a sponsor, or support needed to move a workstream forward. Phrase them as asks of Dell, not risks or tasks for us.",
  "Name the portfolio company first in each bullet.",
  "Write neutrally and professionally so the page can be shared with Dell.",
  "Never mention internal priorities, ROI, rankings, investment amounts, ownership, valuations, or internal opinions of people.",
  "Do not invent facts or dates not in the input. If a list has nothing concrete, return an empty array.",
].join(" ");

export async function draftDellQuarterSummary(
  quarter: string,
  kind: "past" | "next",
): Promise<{ positive: string[]; watch: string[]; concerning: string[] }> {
  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) throw new Error("V.I.C. isn't connected right now.");
  const { readWorkstreams, CHANGE_LOG_TAB } = await import("./portco-store.server");
  const { fetchSheetTabIfExists } = await import("./sheets.server");
  const {
    dellRowsFrom, formatQuarter, movementInWindow, nextQuarter, quarterRange, sanitizeQuarterBullets, statusChangesFromLog, workstreamsOf,
  } = await import("@/lib/dell-leverage");

  const [all, log] = await Promise.all([readWorkstreams(), fetchSheetTabIfExists(CHANGE_LOG_TAB).catch(() => null)]);
  const rows = dellRowsFrom(all);
  const changes = log ? statusChangesFromLog(log) : [];
  const range = quarterRange(quarter);
  const today = new Date().toISOString().slice(0, 10);
  // If we're early in the quarter, widen the movement lookback to 90 days so V.I.C. still sees recent shifts.
  const daysSinceStart = Math.floor((Date.parse(today) - Date.parse(range.from)) / 86_400_000);
  const moveFrom = daysSinceStart >= 0 && daysSinceStart < 30
    ? new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)
    : range.from;
  const moves = movementInWindow(changes, rows, moveFrom, range.to);
  const workstreams = workstreamsOf(rows);
  const active = workstreams.filter((w) => !w.completed && !w.noSuccess);
  const closed = workstreams.filter((w) => w.completed || w.noSuccess);

  const moveLines = moves.slice(0, 35).map((m) =>
    `- [${m.kind}] ${m.company} — ${m.name} (${m.motion}): ${m.from} → ${m.to} (${m.at})`,
  );
  const wsLine = (w: (typeof workstreams)[number]) => {
    const motions = w.motions.map((m) => `${m.motion}: ${m.statuses.join(", ") || m.stage}`).join(" | ");
    const bits = [
      `- ${w.company} — ${w.name} [${motions}]`,
      w.bu ? `BU: ${w.bu}` : "",
      w.dtcStatus ? `DTC status: ${w.dtcStatus}` : "",
      w.engagementNotes ? `Notes: ${g(w.engagementNotes).slice(0, 300)}` : "",
      w.asks.length ? `Asks: ${w.asks.join("; ").slice(0, 220)}` : "",
    ].filter(Boolean);
    return bits.join(" · ");
  };

  const prompt = [
    kind === "past"
      ? `Quarter being summarized (looking back): ${formatQuarter(quarter)} (${range.from} to ${range.to}).`
      : `Quarter being planned (looking forward): ${formatQuarter(nextQuarter(quarter))} (after ${formatQuarter(quarter)}).`,
    "",
    `Status movement (${moveFrom} to ${range.to}, ${moves.length} total):`,
    moveLines.length ? moveLines.join("\n") : "(No logged status moves in this window.)",
    "",
    `Active Dell workstreams (${active.length}):`,
    active.slice(0, 60).map(wsLine).join("\n") || "(None)",
    ...(kind === "past" && closed.length
      ? ["", `Completed / No Success workstreams (${closed.length}, most recent first):`, closed.slice(0, 20).map(wsLine).join("\n")]
      : []),
  ].join("\n");

  const runId = createLovableAiGatewayRunIdFetch();
  const provider = createOpenAI({ baseURL: "https://ai.gateway.lovable.dev/v1", apiKey, headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" }, fetch: runId.fetch });

  if (kind === "past") {
    const res = await generateText({
      model: provider.responses("openai/gpt-6-astra"),
      system: QUARTER_SYSTEM_PAST,
      prompt,
      output: Output.object({ schema: PastSummarySchema }),
      providerOptions: { openai: { store: false } },
    });
    const out = res.output as z.infer<typeof PastSummarySchema>;
    return {
      positive: sanitizeQuarterBullets(out.positive || [], 6),
      watch: [],
      concerning: sanitizeQuarterBullets(out.concerning || [], 6),
    };
  }
  const res = await generateText({
    model: provider.responses("openai/gpt-6-astra"),
    system: QUARTER_SYSTEM_NEXT,
    prompt,
    output: Output.object({ schema: NextSummarySchema }),
    providerOptions: { openai: { store: false } },
  });
  const out = res.output as z.infer<typeof NextSummarySchema>;
  return {
    positive: [],
    watch: sanitizeQuarterBullets(out.watch || [], 6),
    concerning: sanitizeQuarterBullets(out.concerning || [], 6),
  };
}
