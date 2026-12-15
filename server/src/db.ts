import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in server/.env");
}

// Service-role client: bypasses row-level security, so it only ever runs on the server.
export const db = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export type Role = "user" | "assistant";
export interface StoredMessage {
  role: Role;
  content: string;
  created_at: string;
}

/** Resolves the Supabase user behind a bearer token from the app, or null. */
export async function userFromToken(token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

export async function recentMessages(userId: string, limit = 30): Promise<StoredMessage[]> {
  const { data, error } = await db
    .from("messages")
    .select("role, content, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data as StoredMessage[]).reverse();
}

export async function saveMessage(userId: string, role: Role, content: string): Promise<number> {
  const { data, error } = await db
    .from("messages")
    .insert({ user_id: userId, role, content })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as number;
}
