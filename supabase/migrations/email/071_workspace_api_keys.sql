-- 071: Workspace API keys for the public API (/api/v1/*).
-- A key is shown once when it is made. Only its SHA-256 hash and a short prefix are kept,
-- so a database read can't recover a working key. Only the server reads or writes this
-- table: owners and admins manage keys through the app, which checks their role first.
-- Safe to run more than once.

create table if not exists public.workspace_api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null,
  scopes text[] not null default array['leads:read', 'leads:write']::text[],
  created_by uuid,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  constraint workspace_api_keys_name_length check (char_length(btrim(name)) between 1 and 80),
  constraint workspace_api_keys_prefix_format check (key_prefix ~ '^sp_live_[A-Za-z0-9_-]{6}$'),
  constraint workspace_api_keys_hash_format check (key_hash ~ '^[0-9a-f]{64}$'),
  constraint workspace_api_keys_scopes_valid check (
    cardinality(scopes) >= 1
    and scopes <@ array['leads:read', 'leads:write']::text[]
  )
);

comment on table public.workspace_api_keys is
  'API keys for the public API. Stores only a hash of each key. Read and written by the server only.';

-- Each request looks its key up by hash.
create unique index if not exists idx_workspace_api_keys_hash
  on public.workspace_api_keys (key_hash);

-- Settings lists a workspace's keys, newest first.
create index if not exists idx_workspace_api_keys_workspace
  on public.workspace_api_keys (workspace_id, created_at desc);

alter table public.workspace_api_keys enable row level security;

-- No policies: browsers get nothing, even for their own workspace.
-- The service role (which skips RLS) is the only reader and writer.
revoke all on public.workspace_api_keys from anon;
revoke all on public.workspace_api_keys from authenticated;
grant select, insert, update, delete on public.workspace_api_keys to service_role;
