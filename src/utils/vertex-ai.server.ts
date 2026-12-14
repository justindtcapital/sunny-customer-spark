// One place for AI SDK model calls: Gemini Flash on the team's own Google Cloud
// (Vertex AI) project — the same account gemini.server.ts already uses. V.I.C.
// chat, its helpers and structured drafts all get their model here. Server-only.
import { createVertex } from "@ai-sdk/google-vertex/edge";
import { generateText, Output, type LanguageModel, type ToolCallRepairFunction, type ToolSet } from "ai";
import type { z } from "zod";
import { GEMINI_MODEL, getVertexServiceAccount } from "./gemini.server";
import { getVertexProject } from "./google.server";
import { mayFillMissing, repairToolInput, type ToolJsonSchema } from "@/lib/vic-tool-repair";

export function isVertexAiConfigured(): boolean {
  return Boolean(getVertexProject());
}

/** Gemini Flash through Vertex AI, signed in with the project's service account. */
export async function geminiFlash(): Promise<LanguageModel> {
  const project = getVertexProject();
  if (!project) throw new Error("Google Gemini is not configured (GOOGLE_CLOUD_PROJECT).");
  // Google's global route by default: the single-region route intermittently queued
  // requests for minutes or refused them ("resource exhausted") under shared capacity.
  // GEMINI_CHAT_LOCATION pins a region if one is ever required.
  const location = process.env["GEMINI_CHAT_LOCATION"] || "global";
  const vertex = createVertex({ project, location, googleCredentials: await getVertexServiceAccount() });
  return vertex(GEMINI_MODEL);
}

/**
 * Gemini 2.5 spends output tokens on thinking before the answer; cap it per call.
 * `showThoughts` streams the reasoning summary (V.I.C. chat only).
 */
export function flashThinking(budget: number, showThoughts = false) {
  return { vertex: { thinkingConfig: { thinkingBudget: budget, includeThoughts: showThoughts } } };
}

/** Tidies the tool inputs Gemini gets slightly wrong (see vic-tool-repair) before validation fails them. */
export const repairGeminiToolCall: ToolCallRepairFunction<ToolSet> = async ({ toolCall, inputSchema, error }) => {
  if (error.name === "AI_NoSuchToolError") return null;
  try {
    const schema = (await inputSchema({ toolName: toolCall.toolName })) as ToolJsonSchema;
    const repaired = repairToolInput(JSON.parse(toolCall.input || "{}"), schema, mayFillMissing(toolCall.toolName));
    return { ...toolCall, input: JSON.stringify(repaired) };
  } catch {
    return null;
  }
};

/** One structured answer from Gemini Flash, validated against a schema. */
export async function geminiObject<S extends z.ZodTypeAny>(opts: {
  schema: S;
  system: string;
  prompt: string;
  thinking?: number;
  abortSignal?: AbortSignal;
}): Promise<z.infer<S>> {
  const res = await generateText({
    model: await geminiFlash(),
    system: opts.system,
    prompt: opts.prompt,
    output: Output.object({ schema: opts.schema }),
    providerOptions: flashThinking(opts.thinking ?? 512),
    ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
  });
  return res.output as z.infer<S>;
}

/** User-facing wording for a failed Gemini call. */
export function geminiErrorMessage(e: unknown, fallback: string): string {
  const status = (e as { statusCode?: number } | null)?.statusCode;
  if (status === 429) return "V.I.C. is busy right now. Try again in a minute.";
  if (status === 401 || status === 403) return "V.I.C. couldn't sign in to Google Gemini. The Google Cloud connection needs checking.";
  return fallback;
}
