import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";

const ReplySchema = z.object({
  reply: z.string(),
  draft: z.object({
    kind: z.enum(["fix", "feature"]), title: z.string(), description: z.string(), lovablePrompt: z.string(),
    priority: z.enum(["low", "medium", "high"]), effort: z.enum(["small", "medium", "large"]),
  }).nullable(),
});

export interface AssistantTurn { role: "user" | "assistant"; text: string }
export interface AssistantReply {
  reply: string;
  draft: { kind: "fix" | "feature"; title: string; description: string; lovablePrompt: string; priority: string; effort: string } | null;
  error: string;
}

const INSTRUCTIONS = `You are the Venture Pulse troubleshooting assistant inside the Admin tab of Venture Pulse, a CRM and portfolio-operations app for DT Capital (pages: Home with Tell/Ask Venture Pulse, Network, Prospecting, My Actions, Events planner, PortCo, Partners, Campaigns builder, Dashboard with Notes Imports and Activity Review, Admin).
Help teammates: explain how a process works, diagnose what they are seeing, and when they report a problem or want something new, turn it into a ticket.
You CANNOT change the app yourself. Never claim a fix is live. A builder will implement tickets in Lovable.
Ask at most one short clarifying question when the issue is unclear. Keep replies under 120 words, plain language.
When you have enough detail for a ticket, set draft: kind "fix" for something broken, "feature" for new or changed behaviour; title short; description of what the user sees and expects; lovablePrompt a precise, self-contained build instruction for Lovable naming the page and expected behaviour; priority low|medium|high; effort small|medium|large (your best guess of build size). Otherwise draft is null.`;

export const askAdminAssistantFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((input: { turns: AssistantTurn[]; page?: string }) => ({
    turns: (input.turns || []).slice(-20).map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", text: String(t.text || "").slice(0, 6000) })) as AssistantTurn[],
    page: String(input.page || "").slice(0, 200),
  }))
  .handler(async ({ data }): Promise<AssistantReply> => {
    const { generateText, Output } = await import("ai");
    const { flashThinking, geminiErrorMessage, geminiFlash, isVertexAiConfigured } = await import("./vertex-ai.server");
    if (!isVertexAiConfigured()) return { reply: "", draft: null, error: "The assistant is not configured." };
    try {
      const res = await generateText({
        model: await geminiFlash(),
        system: INSTRUCTIONS + (data.page ? `\nUser came from page: ${data.page}` : ""),
        messages: data.turns.map((t) => ({ role: t.role, content: t.text })),
        output: Output.object({ schema: ReplySchema }),
        providerOptions: flashThinking(1024),
      });
      const o = res.output as z.infer<typeof ReplySchema>;
      return { reply: o.reply || "", draft: o.draft || null, error: "" };
    } catch (e) {
      console.error("admin assistant failed", e);
      return { reply: "", draft: null, error: geminiErrorMessage(e, "The assistant couldn't answer right now.") };
    }
  });
