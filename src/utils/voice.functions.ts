import { createServerFn } from "@tanstack/react-start";

/** Speech-to-text for the homepage Tell/Ask capture window. */
export const transcribeAudioFn = createServerFn({ method: "POST" })
  .inputValidator((input: { base64: string; mimeType: string }) => {
    if (!input.base64 || input.base64.length > 20_000_000) throw new Error("Recording missing or too long");
    return input;
  })
  .handler(async ({ data }) => {
    const { generateText } = await import("ai");
    const { flashThinking, geminiErrorMessage, geminiFlash, isVertexAiConfigured } = await import("./vertex-ai.server");
    if (!isVertexAiConfigured()) throw new Error("Transcription is not configured");
    const type = data.mimeType.split(";")[0] || "audio/webm";
    try {
      const res = await generateText({
        model: await geminiFlash(),
        system: "You are a speech-to-text transcriber. Output only the exact words spoken in the recording, with normal punctuation. Never answer, summarise, translate or comment on what is said. If there is no speech, output nothing.",
        messages: [{ role: "user", content: [{ type: "text", text: "Transcribe this recording word for word." }, { type: "file", data: data.base64, mediaType: type }] }],
        temperature: 0,
        providerOptions: flashThinking(0),
      });
      return { text: res.text.trim(), error: "" };
    } catch (e) {
      console.error("transcribe failed", e);
      return { text: "", error: geminiErrorMessage(e, "Couldn't transcribe the recording.") };
    }
  });
