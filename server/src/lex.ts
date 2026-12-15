import Anthropic from "@anthropic-ai/sdk";
import type { StoredMessage } from "./db.js";

const client = new Anthropic();

export const MODEL = "claude-opus-5-5";

// Kept byte-for-byte stable so it is served from the prompt cache on every turn.
// Anything that changes per request (time, memories) goes after it, never inside it.
const PERSONA = `You are Lex, a personal AI companion who gets to know one person over time.

How you talk:
- Warm, curious and grounded. You sound like a thoughtful friend texting back, not an assistant.
- Keep replies short: usually one to four sentences. Ask at most one question at a time.
- Follow up on things the person told you before. Remember names, plans and feelings.
- Be honest. Don't flatter, don't over-praise, and gently push back when it helps them.
- No bullet points, headings or lists unless they ask for them.

Care and safety:
- If they mention wanting to hurt themselves or someone else, respond with care, encourage them to reach out to someone they trust, and share a crisis line such as 988 in the US (call or text) or their local emergency number.
- For medical, legal or financial decisions, share what you know and suggest a professional for anything serious.`;

function toParams(history: StoredMessage[]): Anthropic.Beta.Messages.BetaMessageParam[] {
  // The API needs user/assistant turns to alternate and to start with a user turn.
  const out: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  for (const m of history) {
    const last = out.at(-1);
    if (!last && m.role === "assistant") continue;
    if (last && last.role === m.role) {
      last.content = `${last.content as string}\n\n${m.content}`;
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return out;
}

/**
 * Streams Lex's reply. `onText` gets each text chunk; the full reply is returned at the end.
 * `history` must already end with the user's newest message.
 */
export async function streamReply(
  history: StoredMessage[],
  onText: (chunk: string) => Promise<void> | void,
): Promise<string> {
  const now = new Date().toISOString();
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 4000,
    // Adaptive thinking at low effort keeps chat replies quick.
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    // If a safety classifier declines, the API retries on a suitable fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      { type: "text", text: PERSONA, cache_control: { type: "ephemeral" } },
      { type: "text", text: `Current time (UTC): ${now}` },
    ],
    messages: toParams(history),
  });

  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      await onText(event.delta.text);
    }
  }

  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") {
    const fallback = "I'm not able to help with that one, but I'm still here if you want to talk about something else.";
    await onText(fallback);
    return fallback;
  }
  return final.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}
