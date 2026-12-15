import { fetch } from "expo/fetch";
import { getToken } from "./supabase";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787";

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
