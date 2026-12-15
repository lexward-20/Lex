-- Lex Phase 2: structured personal memory.
-- Each memory tracks: information, category, source, date recorded, last updated,
-- confidence, sensitivity, current/historical status, related goals and next actions.

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  category text not null check (category in (
    'identity', 'professional_experience', 'resume_accomplishments', 'career_goals',
    'job_applications', 'interviews', 'relationships', 'financial', 'business_opportunities',
    'health_fitness', 'family_commitments', 'technology_preferences', 'active_projects',
    'communication_preferences', 'decisions_lessons', 'long_term_ambitions', 'tasks_deadlines',
    'documents_research', 'personal_preferences', 'conversation_history'
  )),
  content text not null,
  source text not null default 'conversation'
    check (source in ('profile_import', 'conversation', 'user_edit')),
  source_message_id bigint references public.messages (id) on delete set null,
  confidence text not null default 'confirmed'
    check (confidence in ('confirmed', 'inferred', 'assumed')),
  sensitivity text not null default 'low'
    check (sensitivity in ('low', 'medium', 'high')),
  status text not null default 'current'
    check (status in ('current', 'historical')),
  related_goals text[] not null default '{}',
  next_actions text[] not null default '{}',
  pinned boolean not null default false,
  superseded_by uuid references public.memories (id) on delete set null,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists memories_user_status_idx
  on public.memories (user_id, status, category);

alter table public.memories enable row level security;

drop policy if exists "read own memories" on public.memories;
create policy "read own memories" on public.memories
  for select using (auth.uid() = user_id);

-- Phase 3 adds: check_ins, push_tokens. Vector search (pgvector) is added once
-- the memory count outgrows sending every current memory with each message.
