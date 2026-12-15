import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamText } from "hono/streaming";
import { recentMessages, saveMessage, userFromToken } from "./db.js";
import { streamReply } from "./lex.js";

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
  const history = await recentMessages(userId, 30);

  return streamText(c, async (stream) => {
    try {
      const reply = await streamReply(history, async (chunk) => {
        await stream.write(chunk);
      });
      if (reply) await saveMessage(userId, "assistant", reply);
    } catch (err) {
      console.error("chat failed", err);
      await stream.write("\n\n(Sorry, I lost my train of thought. Try again in a moment.)");
    }
  });
});

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`Lex server listening on http://localhost:${port}`);
