-- ====================================================================
-- Slice 2 Migration: Campaigns, Campaign Steps, & Campaign Accounts
-- ====================================================================

-- 1. Campaigns table
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'completed')),
  timezone text not null default 'Asia/Kolkata',
  send_days text[] not null default array['mon','tue','wed','thu','fri'],
  send_window_start text not null default '09:00',
  send_window_end text not null default '18:00',
  min_delay_seconds int not null default 120,
  max_delay_seconds int not null default 300,
  stop_on_reply boolean not null default true,
  insert_unsubscribe_header boolean not null default true,
  auto_pause_bounce_rate numeric(5,2) not null default 5.00,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Campaign Steps table (supports relative, window, and exact schedule modes)
create table if not exists public.campaign_steps (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  step_order int not null check (step_order >= 1),
  schedule_mode text not null default 'relative' check (schedule_mode in ('relative', 'window', 'exact')),
  delay_days int not null default 0 check (delay_days >= 0),
  delay_hours int not null default 0 check (delay_hours >= 0 and delay_hours <= 23),
  allowed_days text[],
  window_start text,
  window_end text,
  exact_send_at timestamptz,
  text_only boolean not null default false,
  variants jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, step_order)
);

-- 3. Campaign Accounts table (Multi-Inbox Rotation join table)
create table if not exists public.campaign_accounts (
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  email_account_id uuid not null references public.email_accounts(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (campaign_id, email_account_id)
);

-- 4. Foreign Key & Performance Indexes
create index if not exists idx_campaigns_workspace_id on public.campaigns(workspace_id);
create index if not exists idx_campaigns_status on public.campaigns(status);
create index if not exists idx_campaign_steps_campaign_id on public.campaign_steps(campaign_id);
create index if not exists idx_campaign_steps_workspace_id on public.campaign_steps(workspace_id);
create index if not exists idx_campaign_accounts_campaign_id on public.campaign_accounts(campaign_id);
create index if not exists idx_campaign_accounts_email_account_id on public.campaign_accounts(email_account_id);
create index if not exists idx_campaign_accounts_workspace_id on public.campaign_accounts(workspace_id);

-- 5. Enable Row Level Security (RLS)
alter table public.campaigns enable row level security;
alter table public.campaign_steps enable row level security;
alter table public.campaign_accounts enable row level security;

-- 6. RLS Policies: Campaigns
drop policy if exists "Workspace members can view campaigns" on public.campaigns;
create policy "Workspace members can view campaigns"
  on public.campaigns for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert campaigns" on public.campaigns;
create policy "Workspace members can insert campaigns"
  on public.campaigns for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update campaigns" on public.campaigns;
create policy "Workspace members can update campaigns"
  on public.campaigns for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete campaigns" on public.campaigns;
create policy "Workspace members can delete campaigns"
  on public.campaigns for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 7. RLS Policies: Campaign Steps
drop policy if exists "Workspace members can view campaign steps" on public.campaign_steps;
create policy "Workspace members can view campaign steps"
  on public.campaign_steps for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert campaign steps" on public.campaign_steps;
create policy "Workspace members can insert campaign steps"
  on public.campaign_steps for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update campaign steps" on public.campaign_steps;
create policy "Workspace members can update campaign steps"
  on public.campaign_steps for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete campaign steps" on public.campaign_steps;
create policy "Workspace members can delete campaign steps"
  on public.campaign_steps for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 8. RLS Policies: Campaign Accounts
drop policy if exists "Workspace members can view campaign accounts" on public.campaign_accounts;
create policy "Workspace members can view campaign accounts"
  on public.campaign_accounts for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert campaign accounts" on public.campaign_accounts;
create policy "Workspace members can insert campaign accounts"
  on public.campaign_accounts for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update campaign accounts" on public.campaign_accounts;
create policy "Workspace members can update campaign accounts"
  on public.campaign_accounts for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete campaign accounts" on public.campaign_accounts;
create policy "Workspace members can delete campaign accounts"
  on public.campaign_accounts for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 9. Role Grants & Schema Permissions
grant all privileges on table public.campaigns to postgres, service_role;
grant select, insert, update, delete on table public.campaigns to authenticated;

grant all privileges on table public.campaign_steps to postgres, service_role;
grant select, insert, update, delete on table public.campaign_steps to authenticated;

grant all privileges on table public.campaign_accounts to postgres, service_role;
grant select, insert, update, delete on table public.campaign_accounts to authenticated;
