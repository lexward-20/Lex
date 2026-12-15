# Lex

Lex is a personal AI companion for your phone. It remembers your life, checks in on its own, and shows you exactly what it knows. It runs on Claude Opus 5.5.

Design doc: [Lex, a personal AI companion: design and MVP plan](https://claude.ai/artifact/ENaY3fruZ4HZAM48B8CvEy)

## Status

| Phase | What | State |
| --- | --- | --- |
| 1 | Chat that streams | Done |
| 2 | Memory (extraction, retrieval, Memories tab) | Next |
| 3 | Proactive check-ins by push | Planned |
| 4 | Onboarding, weekly reflection, safety, TestFlight | Planned |

## Layout

```
app/                   Expo (React Native) app, TypeScript
  App.tsx              Chat screen
  src/api.ts           Talks to the server, reads the streamed reply
  src/supabase.ts      Auth (anonymous sign-in for Phase 1)
server/                Hono API server on Node
  src/index.ts         Routes: /api/chat (streams), /api/messages
  src/lex.ts           Lex's persona and the Claude call
  src/db.ts            Supabase access
supabase/migrations/   Database schema
```

## Setup

You need Node 20 or newer, a free [Supabase](https://supabase.com) project, an [Anthropic Console](https://console.anthropic.com) account, and the Expo Go app on your phone.

### 1. Database

1. Create a Supabase project.
2. Open SQL Editor, paste `supabase/migrations/0001_init.sql`, and run it.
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

## How a message flows

1. The app signs in (anonymously for now) and sends the message with its Supabase token.
2. The server saves it, loads the last 30 messages, and streams a reply from `claude-opus-5-5` with adaptive thinking at `low` effort.
3. Lex's persona is a fixed system prompt, prompt-cached so each turn pays mostly for new text.
4. Server-side refusal fallbacks (`fallbacks: "default"`) are on, so a safety-classifier decline is retried on a fallback model in the same call.
5. The full reply is saved, and the app shows it as it arrives.
