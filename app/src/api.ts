import { fetch } from "expo/fetch";
import { getToken } from "./supabase";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "https://lex-production-2780ef15.up.railway.app";

export type ChatMessage = { role: "user" | "assistant"; content: string };

export async function loadHistory(): Promise<ChatMessage[]> {
  const token = await getToken();
  const res = await fetch(`${API_URL}/api/messages`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`History failed: ${res.status}`);
  const body = (await res.json()) as { messages: ChatMessage[] };
  return body.messages.map(({ role, content }) => ({ role, content }));
}

/** Sends a message and calls `onChunk` with the reply text as it streams in. */
export async function sendMessage(message: string, onChunk: (text: string) => void): Promise<void> {
  const token = await getToken();
  const res = await fetch(`${API_URL}/api/chat`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (!res.ok || !res.body) throw new Error(`Chat failed: ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
}

export type Memory = {
  id: string;
  category: string;
  content: string;
  source: "profile_import" | "conversation" | "user_edit";
  confidence: "confirmed" | "inferred" | "assumed";
  sensitivity: "low" | "medium" | "high";
  status: "current" | "historical";
  related_goals: string[];
  next_actions: string[];
  pinned: boolean;
  recorded_at: string;
  updated_at: string;
};

async function authed(path: string, init: { method?: string; body?: unknown } = {}) {
  const token = await getToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

export async function getUserId(): Promise<string> {
  return ((await authed("/api/me")) as { userId: string }).userId;
}

export async function listMemories(includeHistory: boolean): Promise<Memory[]> {
  const body = (await authed(`/api/memories${includeHistory ? "?history=1" : ""}`)) as { memories: Memory[] };
  return body.memories;
}

export async function updateMemory(
  id: string,
  patch: Partial<Pick<Memory, "content" | "pinned" | "status">>,
): Promise<Memory> {
  return ((await authed(`/api/memories/${id}`, { method: "PATCH", body: patch })) as { memory: Memory }).memory;
}

export async function deleteMemory(id: string): Promise<void> {
  await authed(`/api/memories/${id}`, { method: "DELETE" });
}

export async function exportData(): Promise<string> {
  return JSON.stringify(await authed("/api/export"), null, 2);
}

export type CheckIn = {
  id: string;
  kind: "follow_up" | "daily_briefing" | "weekly_review";
  send_at: string;
  topic: string;
};

export async function registerPushToken(token: string, timezone: string): Promise<void> {
  await authed("/api/push-token", { method: "POST", body: { token, timezone } });
}

export async function listCheckIns(): Promise<CheckIn[]> {
  return ((await authed("/api/check-ins")) as { checkIns: CheckIn[] }).checkIns;
}

export async function cancelCheckIn(id: string): Promise<void> {
  await authed(`/api/check-ins/${id}`, { method: "DELETE" });
}

export async function importProfile(text: string): Promise<void> {
  await authed("/api/import-profile", { method: "POST", body: { text } });
}
