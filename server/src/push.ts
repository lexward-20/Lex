import { pushTokens, removePushToken } from "./checkins.js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

interface PushTicket {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
}

/** Sends a notification to every device the user registered. Returns how many accepted it. */
export async function sendPush(userId: string, body: string, data: Record<string, unknown> = {}): Promise<number> {
  const tokens = await pushTokens(userId);
  if (!tokens.length) return 0;
  const preview = body.length > 178 ? `${body.slice(0, 177).trimEnd()}…` : body;
  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(tokens.map((to) => ({ to, title: "Lex", body: preview, sound: "default", data }))),
  });
  if (!res.ok) throw new Error(`Expo push failed: ${res.status} ${await res.text()}`);
  const { data: tickets } = (await res.json()) as { data: PushTicket[] };
  let delivered = 0;
  for (const [i, ticket] of tickets.entries()) {
    if (ticket.status === "ok") delivered++;
    else if (ticket.details?.error === "DeviceNotRegistered") await removePushToken(tokens.at(i)!);
    else console.error("push ticket error", ticket.message);
  }
  return delivered;
}
