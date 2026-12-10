-- Letterfield online services on Supabase: cloud saves and lobby chat.
-- Run once in the Supabase SQL editor. Email sign-in uses Supabase Auth, which needs no tables here.

-- One saved progress record per player. Only its owner can read or write it.
create table if not exists public.saves (
  user_id    uuid primary key references auth.users on delete cascade,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.saves enable row level security;
create policy "read own save"   on public.saves for select using (auth.uid() = user_id);
create policy "insert own save" on public.saves for insert with check (auth.uid() = user_id);
create policy "update own save" on public.saves for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Lobby chat. Anyone can read; nobody can write directly. Messages arrive only through the
-- post-message function, which signs in as the service role after the slur check and rate limit.
create table if not exists public.messages (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users on delete cascade,
  name       text not null check (char_length(name) between 2 and 24),
  text       text not null check (char_length(text) between 1 and 200),
  created_at timestamptz not null default now()
);
alter table public.messages enable row level security;
create policy "anyone reads chat" on public.messages for select using (true);
create index if not exists messages_user_time on public.messages (user_id, created_at desc);

-- Keep the table small: delete messages older than seven days. Schedule with pg_cron if available:
--   select cron.schedule('prune-chat', '17 3 * * *', $$delete from public.messages where created_at < now() - interval '7 days'$$);
