import { z } from "zod";
import { db } from "./db.js";

export const CATEGORIES = [
  "identity",
  "professional_experience",
  "resume_accomplishments",
  "career_goals",
  "job_applications",
  "interviews",
  "relationships",
  "financial",
  "business_opportunities",
  "health_fitness",
  "family_commitments",
  "technology_preferences",
  "active_projects",
  "communication_preferences",
  "decisions_lessons",
  "long_term_ambitions",
  "tasks_deadlines",
  "documents_research",
  "personal_preferences",
  "conversation_history",
] as const;

export const CATEGORY_LABELS: Record<Category, string> = {
  identity: "Identity and personal information",
  professional_experience: "Professional experience",
  resume_accomplishments: "Resume and accomplishments",
  career_goals: "Career goals",
  job_applications: "Job applications",
  interviews: "Interview history and feedback",
  relationships: "Professional relationships",
  financial: "Financial information",
  business_opportunities: "Business opportunities",
  health_fitness: "Health and fitness",
  family_commitments: "Family and personal commitments",
  technology_preferences: "Technology preferences",
  active_projects: "Active projects",
  communication_preferences: "Communication preferences",
  decisions_lessons: "Decisions and lessons learned",
  long_term_ambitions: "Long-term ambitions",
  tasks_deadlines: "Tasks and deadlines",
  documents_research: "Documents and research",
  personal_preferences: "Personal preferences",
  conversation_history: "Historical conversations",
};

export type Category = (typeof CATEGORIES)[number];
export const Confidence = z.enum(["confirmed", "inferred", "assumed"]);
export const Sensitivity = z.enum(["low", "medium", "high"]);

export interface Memory {
  id: string;
  category: Category;
  content: string;
  source: "profile_import" | "conversation" | "user_edit";
  confidence: z.infer<typeof Confidence>;
  sensitivity: z.infer<typeof Sensitivity>;
  status: "current" | "historical";
  related_goals: string[];
  next_actions: string[];
  pinned: boolean;
  superseded_by: string | null;
  recorded_at: string;
  updated_at: string;
}

const COLUMNS =
  "id, category, content, source, confidence, sensitivity, status, related_goals, next_actions, pinned, superseded_by, recorded_at, updated_at";

export async function listMemories(userId: string, includeHistorical = false): Promise<Memory[]> {
  let q = db.from("memories").select(COLUMNS).eq("user_id", userId);
  if (!includeHistorical) q = q.eq("status", "current");
  const { data, error } = await q.order("category").order("recorded_at");
  if (error) throw error;
  return data as Memory[];
}

/** Short, stable reference ids for the model: the first 8 characters of the uuid. */
export const shortId = (id: string) => id.slice(0, 8);

/** Renders current memories grouped by category, for the chat and extraction prompts. */
export function renderMemories(memories: Memory[]): string {
  if (!memories.length) return "(No memories yet.)";
  const sections: string[] = [];
  for (const category of CATEGORIES) {
    const items = memories.filter((m) => m.category === category);
    if (!items.length) continue;
    const lines = items.map((m) => {
      const tags = [m.confidence !== "confirmed" ? m.confidence : null, m.pinned ? "pinned" : null]
        .filter(Boolean)
        .join(", ");
      const date = m.updated_at.slice(0, 10);
      return `- [${shortId(m.id)}] ${m.content} (${date}${tags ? `; ${tags}` : ""})`;
    });
    sections.push(`## ${CATEGORY_LABELS[category]}\n${lines.join("\n")}`);
  }
  return sections.join("\n\n");
}

export async function insertMemory(
  userId: string,
  m: Pick<Memory, "category" | "content" | "source" | "confidence" | "sensitivity" | "related_goals" | "next_actions">,
  sourceMessageId?: number,
): Promise<string> {
  const { data, error } = await db
    .from("memories")
    .insert({ user_id: userId, ...m, source_message_id: sourceMessageId ?? null })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

/** Keeps the old row as history and points it at its replacement. */
export async function retireMemory(userId: string, id: string, supersededBy?: string): Promise<void> {
  const { error } = await db
    .from("memories")
    .update({ status: "historical", superseded_by: supersededBy ?? null, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", id);
  if (error) throw error;
}

export async function editMemory(
  userId: string,
  id: string,
  patch: Partial<Pick<Memory, "content" | "category" | "pinned" | "status" | "sensitivity">>,
): Promise<Memory | null> {
  const update: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
  // A person correcting their own memory makes it a confirmed fact.
  if (patch.content !== undefined) Object.assign(update, { confidence: "confirmed", source: "user_edit" });
  const { data, error } = await db
    .from("memories")
    .update(update)
    .eq("user_id", userId)
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data as Memory | null;
}

export async function deleteMemory(userId: string, id: string): Promise<boolean> {
  const { error, count } = await db
    .from("memories")
    .delete({ count: "exact" })
    .eq("user_id", userId)
    .eq("id", id);
  if (error) throw error;
  return (count ?? 0) > 0;
}
