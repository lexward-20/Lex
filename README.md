# Lex

Lex is a personal AI companion for your phone. It remembers your life, checks in on its own, and shows you exactly what it knows. It runs on Claude Opus 5.5.

Design doc: [Lex, a personal AI companion: design and MVP plan](https://claude.ai/artifact/ENaY3fruZ4HZAM48B8CvEy)

## Status

| Phase | What | State |
| --- | --- | --- |
| 1 | Chat that streams | Done |
| 2 | Memory (extraction, profile import, Memories tab) | Done |
| 3 | Proactive check-ins by push | Planned |
| 4 | Onboarding, weekly reflection, safety, TestFlight | Planned |

## Layout

```
app/                   Expo (React Native) app, TypeScript
  App.tsx              Chat screen
  src/api.ts           Talks to the server, reads the streamed reply
  src/supabase.ts      Auth (anonymous sign-in for Phase 1)
server/                Hono API server on Node
  src/index.ts         Routes: chat (streams), messages, memories, export
  src/lex.ts           Lex's persona and the Claude call
  src/memory.ts        Memory store: 20 categories, history kept on updates
  src/extract.ts       Turns conversations and profiles into memories
  scripts/             import-profile
  private/             Your profile and other personal files (git-ignored)
supabase/migrations/   Database schema
```

## Setup

You need Node 20 or newer, a free [Supabase](https://supabase.com) project, an [Anthropic Console](https://console.anthropic.com) account, and the Expo Go app on your phone.

### 1. Database

1. Create a Supabase project.
2. Open SQL Editor and run `supabase/migrations/0001_init.sql`, then `0002_memories.sql`.
3. Under Authentication > Sign In / Providers, turn on **Allow anonymous sign-ins**.

### 2. Server

```bash
cd server
npm install
cp .env.example .env   # fill in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
ant auth login         # or set ANTHROPIC_API_KEY in .env
npm run dev
```

The server listens on port 8787. `curl localhost:8787/health` should print `{"ok":true}`.

### 3. App

```bash
cd app
npm install
cp .env.example .env   # Supabase URL + anon key, and EXPO_PUBLIC_API_URL
npx expo start
```

Scan the QR code with Expo Go. Your phone and computer must be on the same Wi-Fi, and `EXPO_PUBLIC_API_URL` must use your computer's LAN IP (for example `http://192.168.1.10:8787`), not `localhost`.

### 4. Load your profile into memory

1. Put your profile in `server/private/profile.md`. That folder is git-ignored, so it never reaches GitHub.
2. Open the app once, go to Memories, and copy your user ID from the bottom of the screen.
3. Run:

```bash
cd server
npm run import-profile -- <your-user-id> private/profile.md
```

Claude splits the profile into individual memories, each with a category, confidence and sensitivity. Pull to refresh the Memories tab to see them.

## Memory model

Every memory stores the information, its category (one of 20, from identity to tasks and deadlines), source, date recorded, last updated, confidence (confirmed, inferred or assumed), sensitivity, current or historical status, related goals and next actions.

- After each reply, Claude reads the exchange and adds, updates or retires memories. An update keeps the old version as history.
- Every current memory is sent with each message, so Lex always has the full picture. Vector search comes later, once memory outgrows that.
- In the app you can correct a memory (it becomes confirmed), delete it, show history, and export everything as JSON.
- Passwords and credentials are never stored.

## How a message flows

1. The app signs in (anonymously for now) and sends the message with its Supabase token.
2. The server saves it, loads the last 30 messages and all current memories, and streams a reply from `claude-opus-5-5` with adaptive thinking at `low` effort.
3. Lex's persona and the memory block are prompt-cached so each turn pays mostly for new text.
4. Server-side refusal fallbacks (`fallbacks: "default"`) are on, so a safety-classifier decline is retried on a fallback model in the same call.
5. The full reply is saved, the app shows it as it arrives, and memory extraction runs in the background.
