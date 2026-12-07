-- ====================================================================
-- Slice 1 Migration: Supabase Multi-Tenant Auth, Workspaces & email_accounts
-- ====================================================================

-- 1. Enable required extensions
create extension if not exists "pgcrypto";

-- 2. Workspaces table
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 3. Workspace members table (join table for multi-tenancy & role-based access)
create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- 4. Email accounts table (AES-256-GCM encrypted credentials)
create table if not exists public.email_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  provider text not null check (provider in ('google_oauth', 'google_app_password', 'custom_imap_smtp')),
  smtp_host text,
  smtp_port int,
  imap_host text,
  imap_port int,
  credentials_encrypted text not null,
  daily_send_limit int not null default 30,
  emails_sent_today int not null default 0,
  is_active boolean not null default true,
  status text not null default 'connected' check (status in ('connected', 'error', 'disconnected')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, email)
);

-- 5. Foreign Key & Performance Indexes
create index if not exists idx_workspaces_owner_id on public.workspaces(owner_id);
create index if not exists idx_workspace_members_user_id on public.workspace_members(user_id);
create index if not exists idx_workspace_members_workspace_id on public.workspace_members(workspace_id);
create index if not exists idx_email_accounts_workspace_id on public.email_accounts(workspace_id);
create index if not exists idx_email_accounts_user_id on public.email_accounts(user_id);
create index if not exists idx_email_accounts_provider on public.email_accounts(provider);

-- 6. Helper Security Definer function to prevent RLS recursion
create or replace function public.get_user_workspace_ids(user_uuid uuid)
returns setof uuid as $$
  select workspace_id from public.workspace_members where user_id = user_uuid;
$$ language sql security definer stable set search_path = public;

grant execute on function public.get_user_workspace_ids(uuid) to authenticated, service_role;

-- 7. Enable Row Level Security (RLS) on all tables
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.email_accounts enable row level security;

-- 8. RLS Policies: Workspace Members
drop policy if exists "Users can view their own memberships" on public.workspace_members;
create policy "Users can view their own memberships"
  on public.workspace_members for select
  using (user_id = (select auth.uid()));

drop policy if exists "Users can insert their own membership" on public.workspace_members;
create policy "Users can insert their own membership"
  on public.workspace_members for insert
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can update their own membership" on public.workspace_members;
create policy "Users can update their own membership"
  on public.workspace_members for update
  using (user_id = (select auth.uid()));

drop policy if exists "Users can delete their own membership" on public.workspace_members;
create policy "Users can delete their own membership"
  on public.workspace_members for delete
  using (user_id = (select auth.uid()));

-- 9. RLS Policies: Workspaces
drop policy if exists "Users can view workspaces they belong to" on public.workspaces;
create policy "Users can view workspaces they belong to"
  on public.workspaces for select
  using (
    owner_id = (select auth.uid())
    or id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Users can create their own workspace" on public.workspaces;
create policy "Users can create their own workspace"
  on public.workspaces for insert
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can update workspace" on public.workspaces;
create policy "Owners can update workspace"
  on public.workspaces for update
  using (owner_id = (select auth.uid()));

drop policy if exists "Owners can delete workspace" on public.workspaces;
create policy "Owners can delete workspace"
  on public.workspaces for delete
  using (owner_id = (select auth.uid()));

-- 10. RLS Policies: Email Accounts
drop policy if exists "Workspace members can view email accounts" on public.email_accounts;
create policy "Workspace members can view email accounts"
  on public.email_accounts for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert email accounts" on public.email_accounts;
create policy "Workspace members can insert email accounts"
  on public.email_accounts for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update email accounts" on public.email_accounts;
create policy "Workspace members can update email accounts"
  on public.email_accounts for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete email accounts" on public.email_accounts;
create policy "Workspace members can delete email accounts"
  on public.email_accounts for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 11. Automatic Workspace Creation Trigger on User Signup
create or replace function public.handle_new_user()
returns trigger as $$
declare
  new_ws_id uuid;
  user_display_name text;
begin
  user_display_name := coalesce(
    new.raw_user_meta_data->>'full_name',
    split_part(new.email, '@', 1),
    'My'
  );

  insert into public.workspaces (name, owner_id)
  values (user_display_name || '''s Workspace', new.id)
  returning id into new_ws_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_ws_id, new.id, 'owner');

  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 12. Role Grants & Schema Permissions
grant usage on schema public to postgres, anon, authenticated, service_role;

grant all privileges on table public.workspaces to postgres, service_role;
grant select, insert, update, delete on table public.workspaces to authenticated;

grant all privileges on table public.workspace_members to postgres, service_role;
grant select, insert, update, delete on table public.workspace_members to authenticated;

grant all privileges on table public.email_accounts to postgres, service_role;
grant select, insert, update, delete on table public.email_accounts to authenticated;

alter default privileges in schema public grant all on tables to postgres, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
