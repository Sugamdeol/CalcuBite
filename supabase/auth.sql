create table if not exists public.calcubite_users (
  id uuid primary key,
  email text not null unique check (email = lower(email)),
  salt text not null,
  password_hash text not null,
  version uuid not null,
  reset_hash text unique,
  reset_expires bigint,
  created_at timestamptz not null default now()
);
create unique index if not exists calcubite_users_email on public.calcubite_users (lower(email));
alter table public.calcubite_users enable row level security;
revoke all on public.calcubite_users from public, anon, authenticated;
grant select,insert,update on public.calcubite_users to service_role;
