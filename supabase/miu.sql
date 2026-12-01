-- Miu: records waiting for the owner's confirmation. Additive, idempotent.
-- RLS on with no policy = only the server (direct DB connection) can read/write.
create table if not exists miu_pending (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  payload jsonb not null,
  status text not null default 'pending',
  result text,
  created_at timestamptz not null default now()
);
alter table public.miu_pending enable row level security;
