-- Lex Phase 3: proactive check-ins, daily briefing and weekly scorecard.

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  timezone text not null default 'America/Chicago',
  briefing_enabled boolean not null default true,
  briefing_hour int not null default 7 check (briefing_hour between 0 and 23),
  weekly_review_enabled boolean not null default true,
  weekly_review_dow int not null default 0 check (weekly_review_dow between 0 and 6), -- 0 = Sunday
  weekly_review_hour int not null default 18 check (weekly_review_hour between 0 and 23),
  quiet_start_hour int not null default 21 check (quiet_start_hour between 0 and 23),
  quiet_end_hour int not null default 7 check (quiet_end_hour between 0 and 23),
  max_follow_ups_per_day int not null default 2 check (max_follow_ups_per_day between 0 and 10),
  updated_at timestamptz not null default now()
);

create table if not exists public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.check_ins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('follow_up', 'daily_briefing', 'weekly_review')),
  send_at timestamptz not null,
  topic text not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'sending', 'sent', 'skipped', 'cancelled')),
  source_message_id bigint references public.messages (id) on delete set null,
  sent_message_id bigint references public.messages (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists check_ins_due_idx on public.check_ins (status, send_at);
create index if not exists check_ins_user_idx on public.check_ins (user_id, status, send_at);

alter table public.user_settings enable row level security;
alter table public.push_tokens enable row level security;
alter table public.check_ins enable row level security;

drop policy if exists "read own settings" on public.user_settings;
create policy "read own settings" on public.user_settings for select using (auth.uid() = user_id);
drop policy if exists "read own check-ins" on public.check_ins;
create policy "read own check-ins" on public.check_ins for select using (auth.uid() = user_id);
-- push_tokens: server only (no policies = no client access).
