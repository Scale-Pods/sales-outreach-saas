-- Local setup for migration 064: the leads and campaigns tables as they stand
-- before it (only the columns 064 touches or reads), with sample rows.
create extension if not exists pgcrypto;
create table if not exists public.workspaces (id uuid primary key default gen_random_uuid(), name text);
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  phone text,
  custom_fields jsonb not null default '{}'::jsonb,
  custom_variables jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  timezone text not null default 'Asia/Kolkata'
);
insert into public.workspaces (id, name) values ('00000000-0000-0000-0000-000000000001', 'ws');
insert into public.leads (workspace_id, email, custom_fields, custom_variables) values
  ('00000000-0000-0000-0000-000000000001', 'sf@x.com', '{"city":"San Francisco","state":"CA","country":"United States"}', '{}'),
  ('00000000-0000-0000-0000-000000000001', 'var@x.com', '{}', '{"country":" Germany "}'),
  ('00000000-0000-0000-0000-000000000001', 'none@x.com', '{"industry":"saas"}', '{}'),
  ('00000000-0000-0000-0000-000000000001', 'blank@x.com', '{"country":""}', '{}');
insert into public.campaigns (workspace_id, name) values ('00000000-0000-0000-0000-000000000001', 'old campaign');
