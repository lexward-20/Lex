import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  CATEGORIES,
  Confidence,
  Sensitivity,
  insertMemory,
  listMemories,
  renderMemories,
  retireMemory,
  shortId,
} from "./memory.js";
import { getSettings, scheduleCheckIn, setCheckInStatus, upcomingCheckIns } from "./checkins.js";
import { formatLocal, parseLocal } from "./time.js";

const client = new Anthropic();

const Operation = z.object({
  action: z.enum(["add", "update", "retire"]),
  memory_id: z.string().nullable().describe("8-character id of an existing memory, for update or retire; null for add"),
  category: z.enum(CATEGORIES),
  content: z.string().describe("One self-contained fact in third person, e.g. 'Alex's target base salary is $180,000–$230,000.'"),
  confidence: Confidence,
  sensitivity: Sensitivity,
  related_goals: z.array(z.string()),
  next_actions: z.array(z.string()),
});
const CheckInOp = z.object({
  action: z.enum(["schedule", "cancel"]),
  check_in_id: z.string().nullable().describe("8-character id of a scheduled check-in, for cancel; null for schedule"),
  send_at_local: z.string().describe("Local time to send, YYYY-MM-DDTHH:MM, for schedule; empty for cancel"),
  topic: z.string().describe("What to follow up on, with the specifics, e.g. 'How the Salesforce panel interview went'"),
});
const Extraction = z.object({ operations: z.array(Operation), check_ins: z.array(CheckInOp) });
export type ExtractionResult = z.infer<typeof Extraction>;

const INSTRUCTIONS = `You maintain the personal knowledge base for Lex, an AI chief of staff for one person.
Read the new material and return the operations that keep the knowledge base accurate.

Rules:
- One fact per memory, self-contained, written in third person using the person's preferred name.
- add: new information not already stored. Prefer a few precise memories over many vague ones.
- update: information that changes or refines an existing memory. Give its memory_id and the full new content. The old version is kept as history automatically.
- retire: an existing memory that is no longer true and has no replacement.
- Do nothing for information that is already stored as stated.
- confidence: "confirmed" when the person stated it; "inferred" when you deduced it; "assumed" for a working assumption. Never invent missing information.
- sensitivity: "high" for health, medical, financial figures, family details and anything private; "medium" for compensation targets and job search details; "low" otherwise.
- related_goals: short names of the person's goals this supports, if any. next_actions: concrete follow-ups the person or Lex should take, if any.
- Dated plans, deadlines and appointments go in tasks_deadlines with the date in the content.
- Never store passwords, credentials, account numbers or authentication codes.
- Small talk with no lasting value produces no operations.

Check-ins (only for conversations; return an empty list for imported documents):
- schedule a follow-up when the person mentions a concrete upcoming event or commitment worth asking about afterwards: an interview, a deadline, a workout or health goal for the day, an important call, an application to submit. Pick a send time shortly after it should be done, during waking hours.
- Do not schedule a follow-up that duplicates one already scheduled, and schedule at most two per conversation.
- cancel a scheduled check-in when the person has already reported the outcome or the event was cancelled.`;

/**
 * Reads new material (a conversation turn or an imported profile), compares it with what is
 * stored, and applies add / update / retire operations. Returns the operations applied.
 */
export async function extractMemories(
  userId: string,
  material: string,
  source: "profile_import" | "conversation",
  sourceMessageId?: number,
): Promise<ExtractionResult["operations"]> {
  const [existing, settings, scheduled] = await Promise.all([
    listMemories(userId),
    getSettings(userId),
    upcomingCheckIns(userId),
  ]);
  const tz = settings.timezone;
  const scheduledList = scheduled.length
    ? scheduled
        .filter((c) => c.kind === "follow_up")
        .map((c) => `- [${shortId(c.id)}] ${formatLocal(new Date(c.send_at), tz)}: ${c.topic}`)
        .join("\n") || "(none)"
    : "(none)";
  const stream = client.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 64000,
    output_config: { effort: "medium", format: zodOutputFormat(Extraction) },
    system: INSTRUCTIONS,
    messages: [
      {
        role: "user",
        content: `<now_local timezone="${tz}">${formatLocal(new Date(), tz)}</now_local>\n\n<scheduled_check_ins>\n${scheduledList}\n</scheduled_check_ins>\n\n<stored_memories>\n${renderMemories(existing)}\n</stored_memories>\n\n<new_material source="${source}">\n${material}\n</new_material>`,
      },
    ],
  });
  const final = await stream.finalMessage();
  if (final.stop_reason !== "end_turn") {
    throw new Error(`Memory extraction stopped early: ${final.stop_reason}`);
  }
  const text = final.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const { operations, check_ins } = Extraction.parse(JSON.parse(text));

  const byShort = new Map(existing.map((m) => [shortId(m.id), m.id]));
  for (const op of operations) {
    const fields = {
      category: op.category,
      content: op.content,
      source,
      confidence: op.confidence,
      sensitivity: op.sensitivity,
      related_goals: op.related_goals,
      next_actions: op.next_actions,
    };
    const targetId = op.memory_id ? byShort.get(op.memory_id.slice(0, 8)) : undefined;
    if (op.action === "add" || (op.action === "update" && !targetId)) {
      await insertMemory(userId, fields, sourceMessageId);
    } else if (op.action === "update" && targetId) {
      const newId = await insertMemory(userId, fields, sourceMessageId);
      await retireMemory(userId, targetId, newId);
    } else if (op.action === "retire" && targetId) {
      await retireMemory(userId, targetId);
    }
  }

  if (source === "conversation") {
    const scheduledByShort = new Map(scheduled.map((c) => [shortId(c.id), c.id]));
    for (const op of check_ins) {
      if (op.action === "schedule") {
        const sendAt = parseLocal(op.send_at_local, tz);
        if (sendAt && sendAt.getTime() > Date.now()) {
          await scheduleCheckIn(userId, "follow_up", sendAt, op.topic, sourceMessageId);
        }
      } else if (op.check_in_id) {
        const id = scheduledByShort.get(op.check_in_id.slice(0, 8));
        if (id) await setCheckInStatus(userId, id, "cancelled");
      }
    }
  }
  return operations;
}
