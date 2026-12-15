import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamText } from "hono/streaming";
import { z } from "zod";
import { recentMessages, saveMessage, userFromToken } from "./db.js";
import { extractMemories } from "./extract.js";
import { streamReply } from "./lex.js";
import { CATEGORIES, Sensitivity, deleteMemory, editMemory, listMemories, renderMemories } from "./memory.js";
import { getSettings, savePushToken, setCheckInStatus, updateSettings, upcomingCheckIns } from "./checkins.js";
import { startWorker } from "./worker.js";

type Env = { Variables: { userId: string } };
const app = new Hono<Env>();

app.use("*", cors());

app.get("/health", (c) => c.json({ ok: true }));

// Every other route needs a Supabase session token from the app.
app.use("/api/*", async (c, next) => {
  const token = c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  const userId = await userFromToken(token);
  if (!userId) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", userId);
  await next();
});

app.get("/api/me", (c) => c.json({ userId: c.get("userId") }));

app.get("/api/messages", async (c) => {
  const messages = await recentMessages(c.get("userId"), 100);
  return c.json({ messages });
});

app.post("/api/chat", async (c) => {
  const userId = c.get("userId");
  const body = await c.req.json<{ message?: unknown }>().catch(() => ({ message: undefined }));
  const text = typeof body.message === "string" ? body.message.trim() : "";
  if (!text) return c.json({ error: "message is required" }, 400);
  if (text.length > 8000) return c.json({ error: "message is too long" }, 400);

  await saveMessage(userId, "user", text);
  const [history, memories, settings] = await Promise.all([
    recentMessages(userId, 30),
    listMemories(userId),
    getSettings(userId),
  ]);

  return streamText(c, async (stream) => {
    try {
      const reply = await streamReply(history, renderMemories(memories), settings.timezone, async (chunk) => {
        await stream.write(chunk);
      });
      if (!reply) return;
      const replyId = await saveMessage(userId, "assistant", reply);
      // Learn from the exchange in the background; the reply has already been sent.
      extractMemories(userId, `Person: ${text}\n\nLex: ${reply}`, "conversation", replyId).catch((err) =>
        console.error("memory extraction failed", err),
      );
    } catch (err) {
      console.error("chat failed", err);
      await stream.write("\n\n(Sorry, something went wrong on my side. Try again in a moment.)");
    }
  });
});

app.get("/api/memories", async (c) => {
  const includeHistorical = c.req.query("history") === "1";
  return c.json({ memories: await listMemories(c.get("userId"), includeHistorical) });
});

const MemoryPatch = z
  .object({
    content: z.string().trim().min(1).max(2000),
    category: z.enum(CATEGORIES),
    pinned: z.boolean(),
    status: z.enum(["current", "historical"]),
    sensitivity: Sensitivity,
  })
  .partial()
  .strict();

app.patch("/api/memories/:id", async (c) => {
  const parsed = MemoryPatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid memory update" }, 400);
  const memory = await editMemory(c.get("userId"), c.req.param("id"), parsed.data);
  return memory ? c.json({ memory }) : c.json({ error: "not found" }, 404);
});

app.delete("/api/memories/:id", async (c) => {
  const deleted = await deleteMemory(c.get("userId"), c.req.param("id"));
  return deleted ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});

// Imports a pasted profile into memory. Runs in the background because it takes a minute or two.
app.post("/api/import-profile", async (c) => {
  const body = await c.req.json<{ text?: unknown }>().catch(() => ({ text: undefined }));
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (text.length < 20) return c.json({ error: "paste your profile text" }, 400);
  if (text.length > 100_000) return c.json({ error: "profile is too long" }, 400);
  const userId = c.get("userId");
  extractMemories(userId, text, "profile_import")
    .then((ops) => console.log(`profile import for ${userId}: ${ops.length} operations`))
    .catch((err) => console.error("profile import failed", err));
  return c.json({ ok: true, status: "importing" }, 202);
});

app.get("/api/export", async (c) => {
  const userId = c.get("userId");
  const [messages, memories] = await Promise.all([recentMessages(userId, 100000), listMemories(userId, true)]);
  return c.json({ exported_at: new Date().toISOString(), memories, messages });
});

const PushRegistration = z.object({
  token: z.string().regex(/^Expo(nent)?PushToken\[.+\]$/),
  timezone: z.string().min(1).max(64).optional(),
});

app.post("/api/push-token", async (c) => {
  const parsed = PushRegistration.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid push token" }, 400);
  const userId = c.get("userId");
  await savePushToken(userId, parsed.data.token);
  const tz = parsed.data.timezone;
  if (tz && Intl.supportedValuesOf("timeZone").includes(tz)) await updateSettings(userId, { timezone: tz });
  return c.json({ ok: true });
});

app.get("/api/check-ins", async (c) => c.json({ checkIns: await upcomingCheckIns(c.get("userId")) }));

app.delete("/api/check-ins/:id", async (c) => {
  const ok = await setCheckInStatus(c.get("userId"), c.req.param("id"), "cancelled");
  return ok ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});

const SettingsPatch = z
  .object({
    timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz)),
    briefing_enabled: z.boolean(),
    briefing_hour: z.number().int().min(0).max(23),
    weekly_review_enabled: z.boolean(),
    weekly_review_dow: z.number().int().min(0).max(6),
    weekly_review_hour: z.number().int().min(0).max(23),
    quiet_start_hour: z.number().int().min(0).max(23),
    quiet_end_hour: z.number().int().min(0).max(23),
    max_follow_ups_per_day: z.number().int().min(0).max(10),
  })
  .partial()
  .strict();

app.get("/api/settings", async (c) => c.json({ settings: await getSettings(c.get("userId")) }));

app.patch("/api/settings", async (c) => {
  const parsed = SettingsPatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid settings" }, 400);
  const userId = c.get("userId");
  const settings = await updateSettings(userId, parsed.data);
  // Reschedule recurring items so a new hour or day takes effect from the next run.
  for (const item of await upcomingCheckIns(userId)) {
    if (item.kind !== "follow_up") await setCheckInStatus(userId, item.id, "cancelled");
  }
  return c.json({ settings });
});

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`Lex server listening on http://localhost:${port}`);
if (process.env.WORKER !== "off") startWorker();
