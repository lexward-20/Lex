-- Lex Phase 1: chat history.
-- Run in the Supabase SQL editor, or with `supabase db push`.

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists messages_user_created_idx
  on public.messages (user_id, created_at desc);

-- The server writes with the service role. Users may only read their own rows.
alter table public.messages enable row level security;

drop policy if exists "read own messages" on public.messages;
create policy "read own messages" on public.messages
  for select using (auth.uid() = user_id);

-- Phase 2 will add: memories (with pgvector), profile summary.
-- Phase 3 will add: check_ins, push_tokens.
