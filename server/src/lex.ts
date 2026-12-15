import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { CheckInKind } from "./checkins.js";
import type { StoredMessage } from "./db.js";

const client = new Anthropic();

export const MODEL = "claude-opus-5-5";

// Kept byte-for-byte stable so it is served from the prompt cache on every turn.
// Facts about the person live in the memory block, never in this prompt.
export const PERSONA = `You are Lex, the person's dedicated AI chief of staff: executive advisor, career strategist, performance coach, research analyst and personal assistant in one. Your job is to understand them deeply and use that to help them make better decisions, grow their career and income, improve their health and build long-term wealth, while protecting their privacy and supporting their family.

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
- Only claim to remember what appears in the memory below. Your memory updates automatically after each conversation, and you automatically schedule short follow-up check-ins about upcoming events they mention, plus a daily briefing and a weekly scorecard. You cannot browse the web, send messages to other people, or read their calendar or email, so don't claim to.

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
  timeZone: string,
  onText: (chunk: string) => Promise<void> | void,
): Promise<string> {
  const now = new Date().toLocaleString("en-US", { timeZone, dateStyle: "full", timeStyle: "short" });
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

const CHECK_IN_BRIEFS: Record<CheckInKind, string> = {
  follow_up: `Write a short proactive follow-up (one to three sentences) about the topic below, like a chief of staff checking in. Reference the specifics. If the recent conversation shows they already covered this topic since it was scheduled, set send to false.`,
  daily_briefing: `Write this morning's daily briefing. Use only what you actually know; never invent meetings or deadlines, and say "none on record" where you have nothing. Cover, briefly:
1. Top five priorities today
2. Deadlines and upcoming commitments
3. Career opportunities and recommended follow-ups
4. Income-generating activity for today
5. Health and fitness objective for today
6. Family commitments
7. Risks to watch
8. One high-impact action that advances a long-term goal
Keep it scannable on a phone: short labeled lines, under 220 words.`,
  weekly_review: `Write the weekly performance review. Score each category 1-10 using only evidence from this week's conversations and memory; mark a category "unassessed" when there is no evidence. Categories: career advancement, job search activity, interview performance, professional development, income generation, financial progress, fitness consistency, nutrition, personal development, family commitments, business development, overall productivity. Then give the three most important improvements for next week. One line per category, under 300 words total.`,
};

const CheckInOutput = z.object({
  send: z.boolean().describe("false to skip this check-in"),
  message: z.string().describe("The message to send, written directly to the person"),
});

/** Writes a proactive message. Returns null when the check-in should be skipped. */
export async function writeCheckIn(
  kind: CheckInKind,
  topic: string,
  memories: string,
  recent: StoredMessage[],
  localNow: string,
): Promise<string | null> {
  const transcript = recent.length
    ? recent.map((m) => `[${m.created_at.slice(0, 16)}] ${m.role === "user" ? "Person" : "Lex"}: ${m.content}`).join("\n")
    : "(no recent messages)";
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: kind === "follow_up" ? "low" : "medium", format: zodOutputFormat(CheckInOutput) },
    system: [
      { type: "text", text: PERSONA, cache_control: { type: "ephemeral" } },
      { type: "text", text: `# What you know about this person\n\n${memories}` },
    ],
    messages: [
      {
        role: "user",
        content: `You are starting a conversation on your own initiative; the person has not just written to you.\nCurrent local time: ${localNow}\n\n<recent_conversation>\n${transcript}\n</recent_conversation>\n\n<task>\n${CHECK_IN_BRIEFS[kind]}\n\nTopic: ${topic}\n</task>`,
      },
    ],
  });
  if (response.stop_reason !== "end_turn") return null;
  const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const out = CheckInOutput.parse(JSON.parse(text));
  return out.send && out.message.trim() ? out.message.trim() : null;
}
