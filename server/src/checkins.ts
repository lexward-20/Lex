import { db } from "./db.js";

export type CheckInKind = "follow_up" | "daily_briefing" | "weekly_review";
export type CheckInStatus = "scheduled" | "sending" | "sent" | "skipped" | "cancelled";

export interface CheckIn {
  id: string;
  user_id: string;
  kind: CheckInKind;
  send_at: string;
  topic: string;
  status: CheckInStatus;
  created_at: string;
}

export interface Settings {
  user_id: string;
  timezone: string;
  briefing_enabled: boolean;
  briefing_hour: number;
  weekly_review_enabled: boolean;
  weekly_review_dow: number;
  weekly_review_hour: number;
  quiet_start_hour: number;
  quiet_end_hour: number;
  max_follow_ups_per_day: number;
}

export const SETTINGS_COLUMNS =
  "user_id, timezone, briefing_enabled, briefing_hour, weekly_review_enabled, weekly_review_dow, weekly_review_hour, quiet_start_hour, quiet_end_hour, max_follow_ups_per_day";
const CHECK_IN_COLUMNS = "id, user_id, kind, send_at, topic, status, created_at";

export async function getSettings(userId: string): Promise<Settings> {
  const { data, error } = await db.from("user_settings").select(SETTINGS_COLUMNS).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (data) return data as Settings;
  const { data: created, error: insertError } = await db
    .from("user_settings")
    .upsert({ user_id: userId }, { onConflict: "user_id" })
    .select(SETTINGS_COLUMNS)
    .single();
  if (insertError) throw insertError;
  return created as Settings;
}

export async function updateSettings(userId: string, patch: Partial<Omit<Settings, "user_id">>): Promise<Settings> {
  await getSettings(userId);
  const { data, error } = await db
    .from("user_settings")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .select(SETTINGS_COLUMNS)
    .single();
  if (error) throw error;
  return data as Settings;
}

export async function savePushToken(userId: string, token: string): Promise<void> {
  const { error } = await db.from("push_tokens").upsert({ token, user_id: userId }, { onConflict: "token" });
  if (error) throw error;
}

export async function pushTokens(userId: string): Promise<string[]> {
  const { data, error } = await db.from("push_tokens").select("token").eq("user_id", userId);
  if (error) throw error;
  return data.map((r) => r.token as string);
}

export async function removePushToken(token: string): Promise<void> {
  await db.from("push_tokens").delete().eq("token", token);
}

export async function usersWithPush(): Promise<string[]> {
  const { data, error } = await db.from("push_tokens").select("user_id");
  if (error) throw error;
  return [...new Set(data.map((r) => r.user_id as string))];
}

export async function upcomingCheckIns(userId: string): Promise<CheckIn[]> {
  const { data, error } = await db
    .from("check_ins")
    .select(CHECK_IN_COLUMNS)
    .eq("user_id", userId)
    .eq("status", "scheduled")
    .order("send_at");
  if (error) throw error;
  return data as CheckIn[];
}

export async function scheduleCheckIn(
  userId: string,
  kind: CheckInKind,
  sendAt: Date,
  topic: string,
  sourceMessageId?: number,
): Promise<void> {
  const { error } = await db.from("check_ins").insert({
    user_id: userId,
    kind,
    send_at: sendAt.toISOString(),
    topic,
    source_message_id: sourceMessageId ?? null,
  });
  if (error) throw error;
}

export async function setCheckInStatus(
  userId: string,
  id: string,
  status: CheckInStatus,
  extra: { send_at?: string; sent_message_id?: number } = {},
): Promise<boolean> {
  const { error, count } = await db
    .from("check_ins")
    .update({ status, ...extra }, { count: "exact" })
    .eq("user_id", userId)
    .eq("id", id);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Atomically claims due check-ins so two workers never send the same one. */
export async function claimDueCheckIns(limit = 20): Promise<CheckIn[]> {
  const { data: due, error } = await db
    .from("check_ins")
    .select("id")
    .eq("status", "scheduled")
    .lte("send_at", new Date().toISOString())
    .order("send_at")
    .limit(limit);
  if (error) throw error;
  if (!due.length) return [];
  const { data: claimed, error: claimError } = await db
    .from("check_ins")
    .update({ status: "sending" })
    .in("id", due.map((r) => r.id))
    .eq("status", "scheduled")
    .select(CHECK_IN_COLUMNS);
  if (claimError) throw claimError;
  return claimed as CheckIn[];
}

export async function hasScheduled(userId: string, kind: CheckInKind): Promise<boolean> {
  const { count, error } = await db
    .from("check_ins")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("kind", kind)
    .in("status", ["scheduled", "sending"]);
  if (error) throw error;
  return (count ?? 0) > 0;
}

export async function followUpsSentSince(userId: string, since: Date): Promise<number> {
  const { count, error } = await db
    .from("check_ins")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("kind", "follow_up")
    .eq("status", "sent")
    .gte("send_at", since.toISOString());
  if (error) throw error;
  return count ?? 0;
}
