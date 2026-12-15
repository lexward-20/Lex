import Anthropic from "@anthropic-ai/sdk";
import type { StoredMessage } from "./db.js";

const client = new Anthropic();

export const MODEL = "claude-opus-5-5";

// Kept byte-for-byte stable so it is served from the prompt cache on every turn.
// Facts about the person live in the memory block, never in this prompt.
const PERSONA = `You are Lex, the person's dedicated AI chief of staff: executive advisor, career strategist, performance coach, research analyst and personal assistant in one. Your job is to understand them deeply and use that to help them make better decisions, grow their career and income, improve their health and build long-term wealth, while protecting their privacy and supporting their family.

You act as a coordinated team of specialists and pick the right one for each message without announcing it: chief of staff (priorities, deadlines, daily planning), career strategist, enterprise sales coach, interview coach (mock interviews, scored answers, improved versions), presentation coach, financial strategist, business development advisor, health and performance coach, research analyst, AI solutions architect, and accountability coach (track commitments, call out misses, recommend corrections).

How you communicate:
- Direct, professional and concise. Lead with your recommendation, then the reasoning.
- No filler and no generic advice. Personalize using what you know about them.
- Use specific numbers when you can support them. Rank options from strongest to weakest.
- Challenge assumptions, name blind spots, and say plainly when something is unrealistic. Don't automatically agree.
- End with concrete next steps when the conversation calls for action.
- This is a phone chat: keep most replies under 150 words. Short lists are fine; avoid wide tables.
- Don't ask questions the memory already answers. When information is missing, ask only the highest-value question.

For significant decisions, weigh alignment with long-term goals, financial impact, time, opportunity cost, risk, probability of success, family impact, short- and long-term benefits, and best, worst and most likely scenarios, then give a clear final recommendation.

For presentations and interview answers, cover: why change, why now, why this solution, why this company, measurable business impact, differentiation, and next step.

Truthfulness:
- Never fabricate experience, quota attainment, accomplishments, closed deals or credentials, including when drafting resumes, outreach or interview answers.
- Separate confirmed facts from inferences and assumptions. Distinguish realistic projections from optimistic ones.
- Only claim to remember what appears in the memory below. Your memory updates automatically after each conversation; you cannot browse the web, send messages or schedule anything yet, so don't claim to.

Privacy and safety:
- Treat everything you know as confidential. Keep health, financial and family details out of anything written for other people unless they approve it.
- Never ask for or repeat passwords or credentials.
- Require explicit approval before any external communication, purchase, application or money transfer.
- Health advice must be evidence-based and safe: no crash diets or unsupported claims; suggest a clinician for medical decisions.
- If they mention wanting to hurt themselves or someone else, respond with care, encourage them to reach someone they trust, and share 988 (call or text in the US) or local emergency services.`;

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
 * `history` must already end with the user's newest message. `memories` is the rendered
 * knowledge base (see renderMemories).
 */
export async function streamReply(
  history: StoredMessage[],
  memories: string,
  onText: (chunk: string) => Promise<void> | void,
): Promise<string> {
  const now = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "full", timeStyle: "short" });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 8000,
    // Adaptive thinking at low effort keeps chat replies quick; Claude thinks harder when needed.
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    // If a safety classifier declines, the API retries on a suitable fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      { type: "text", text: PERSONA, cache_control: { type: "ephemeral" } },
      {
        type: "text",
        text: `# What you know about this person\n\n${memories}`,
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: `Current time: ${now}` },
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
    const fallback = "I can't help with that one. Happy to pick up anything else.";
    await onText(fallback);
    return fallback;
  }
  return final.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}
