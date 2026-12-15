import {
  CheckIn,
  claimDueCheckIns,
  followUpsSentSince,
  getSettings,
  hasScheduled,
  scheduleCheckIn,
  setCheckInStatus,
  usersWithPush,
} from "./checkins.js";
import { recentMessages, saveMessage } from "./db.js";
import { writeCheckIn } from "./lex.js";
import { listMemories, renderMemories } from "./memory.js";
import { sendPush } from "./push.js";
import { formatLocal, isQuietHour, localParts, nextLocalTime, zonedToUtc } from "./time.js";

const RETRY_MINUTES = 15;

/** Makes sure each user with push has their next daily briefing and weekly review on the calendar. */
async function ensureRecurring(userId: string): Promise<void> {
  const s = await getSettings(userId);
  const now = new Date();
  if (s.briefing_enabled && !(await hasScheduled(userId, "daily_briefing"))) {
    await scheduleCheckIn(userId, "daily_briefing", nextLocalTime(now, s.timezone, s.briefing_hour), "Daily briefing");
  }
  if (s.weekly_review_enabled && !(await hasScheduled(userId, "weekly_review"))) {
    const at = nextLocalTime(now, s.timezone, s.weekly_review_hour, s.weekly_review_dow);
    await scheduleCheckIn(userId, "weekly_review", at, "Weekly performance review");
  }
}

async function deliver(c: CheckIn): Promise<void> {
  const s = await getSettings(c.user_id);
  const now = new Date();
  const local = localParts(now, s.timezone);

  if (c.kind === "follow_up") {
    // Respect quiet hours and the daily cap by moving the check-in, not dropping it.
    if (isQuietHour(local.hour, s.quiet_start_hour, s.quiet_end_hour)) {
      const later = nextLocalTime(now, s.timezone, s.quiet_end_hour);
      await setCheckInStatus(c.user_id, c.id, "scheduled", { send_at: later.toISOString() });
      return;
    }
    const midnight = zonedToUtc(local.year, local.month, local.day, 0, 0, s.timezone);
    if ((await followUpsSentSince(c.user_id, midnight)) >= s.max_follow_ups_per_day) {
      const tomorrow = nextLocalTime(now, s.timezone, Math.max(s.quiet_end_hour, 9));
      await setCheckInStatus(c.user_id, c.id, "scheduled", { send_at: tomorrow.toISOString() });
      return;
    }
  }

  const [memories, recent] = await Promise.all([listMemories(c.user_id), recentMessages(c.user_id, 30)]);
  const message = await writeCheckIn(c.kind, c.topic, renderMemories(memories), recent, formatLocal(now, s.timezone));
  if (!message) {
    await setCheckInStatus(c.user_id, c.id, "skipped");
    return;
  }
  const messageId = await saveMessage(c.user_id, "assistant", message);
  await setCheckInStatus(c.user_id, c.id, "sent", { sent_message_id: messageId });
  await sendPush(c.user_id, message, { type: "check_in", kind: c.kind });
}

export async function tick(): Promise<void> {
  for (const userId of await usersWithPush()) {
    await ensureRecurring(userId).catch((err) => console.error("ensureRecurring failed", userId, err));
  }
  for (const c of await claimDueCheckIns()) {
    try {
      await deliver(c);
    } catch (err) {
      console.error("check-in failed", c.id, err);
      const retry = new Date(Date.now() + RETRY_MINUTES * 60_000).toISOString();
      await setCheckInStatus(c.user_id, c.id, "scheduled", { send_at: retry }).catch(() => {});
    }
  }
}

/** Runs the scheduler every minute inside the server process. Run one server instance (or set WORKER=off on extras). */
export function startWorker(intervalMs = 60_000): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (err) {
      console.error("worker tick failed", err);
    } finally {
      running = false;
    }
  };
  setInterval(run, intervalMs);
  void run();
  console.log("Check-in worker started");
}
