-- ====================================================================
-- Slice 3 Migration: Leads, Campaign Leads, Global Blocklist (DNC),
-- & Atomic Lead Claiming RPC for Dispatch Worker
-- ====================================================================

-- 1. Extend email_accounts with dispatch scheduling fields
alter table public.email_accounts 
  add column if not exists last_sent_at timestamptz;

alter table public.email_accounts 
  add column if not exists quota_reset_at timestamptz not null default (date_trunc('day', now()) + interval '1 day');

-- 2. Leads table (Workspace-level reusable contact directory)
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  phone text,
  first_name text,
  last_name text,
  company text,
  job_title text,
  website text,
  custom_fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

-- 3. Campaign Leads table (Campaign enrollment, per-step sequence state, and thread tracking)
create table if not exists public.campaign_leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'queued', 'sent', 'replied', 'bounced', 'unsubscribed', 'failed')),
  current_step_order int not null default 1,
  next_send_at timestamptz,
  assigned_account_id uuid references public.email_accounts(id) on delete set null,
  root_message_id text,
  last_message_id text,
  thread_id text,
  last_subject text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, lead_id)
);

-- 4. Global Blocklist (DNC) table (Email and domain suppressions)
create table if not exists public.global_blocklist (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  value text not null,
  type text not null check (type in ('email', 'domain')),
  reason text not null default 'manual' check (reason in ('manual', 'unsubscribed', 'hard_bounce')),
  created_at timestamptz not null default now(),
  unique (workspace_id, value)
);

-- 5. Foreign Key & Query Performance Indexes
create index if not exists idx_leads_workspace_email on public.leads(workspace_id, email);
create index if not exists idx_leads_workspace_id on public.leads(workspace_id);

create index if not exists idx_campaign_leads_lookup on public.campaign_leads(campaign_id, status, next_send_at);
create index if not exists idx_campaign_leads_workspace_id on public.campaign_leads(workspace_id);
create index if not exists idx_campaign_leads_lead_id on public.campaign_leads(lead_id);
create index if not exists idx_campaign_leads_assigned_account on public.campaign_leads(assigned_account_id);

create index if not exists idx_global_blocklist_lookup on public.global_blocklist(workspace_id, value);
create index if not exists idx_global_blocklist_workspace_id on public.global_blocklist(workspace_id);

-- 6. Enable Row Level Security (RLS)
alter table public.leads enable row level security;
alter table public.campaign_leads enable row level security;
alter table public.global_blocklist enable row level security;

-- 7. RLS Policies: leads
drop policy if exists "Workspace members can view leads" on public.leads;
create policy "Workspace members can view leads"
  on public.leads for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert leads" on public.leads;
create policy "Workspace members can insert leads"
  on public.leads for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update leads" on public.leads;
create policy "Workspace members can update leads"
  on public.leads for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete leads" on public.leads;
create policy "Workspace members can delete leads"
  on public.leads for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 8. RLS Policies: campaign_leads
drop policy if exists "Workspace members can view campaign leads" on public.campaign_leads;
create policy "Workspace members can view campaign leads"
  on public.campaign_leads for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert campaign leads" on public.campaign_leads;
create policy "Workspace members can insert campaign leads"
  on public.campaign_leads for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update campaign leads" on public.campaign_leads;
create policy "Workspace members can update campaign leads"
  on public.campaign_leads for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete campaign leads" on public.campaign_leads;
create policy "Workspace members can delete campaign leads"
  on public.campaign_leads for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 9. RLS Policies: global_blocklist
drop policy if exists "Workspace members can view global blocklist" on public.global_blocklist;
create policy "Workspace members can view global blocklist"
  on public.global_blocklist for select
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can insert global blocklist" on public.global_blocklist;
create policy "Workspace members can insert global blocklist"
  on public.global_blocklist for insert
  with check (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can update global blocklist" on public.global_blocklist;
create policy "Workspace members can update global blocklist"
  on public.global_blocklist for update
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

drop policy if exists "Workspace members can delete global blocklist" on public.global_blocklist;
create policy "Workspace members can delete global blocklist"
  on public.global_blocklist for delete
  using (
    workspace_id in (select public.get_user_workspace_ids((select auth.uid())))
  );

-- 10. Role Grants & Permissions
grant all privileges on table public.leads to postgres, service_role;
grant select, insert, update, delete on table public.leads to authenticated;

grant all privileges on table public.campaign_leads to postgres, service_role;
grant select, insert, update, delete on table public.campaign_leads to authenticated;

grant all privileges on table public.global_blocklist to postgres, service_role;
grant select, insert, update, delete on table public.global_blocklist to authenticated;

-- 11. Atomic RPC: claim_next_campaign_lead
-- Claims 1 eligible pending lead using FOR UPDATE SKIP LOCKED to prevent concurrent double-sends
create or replace function public.claim_next_campaign_lead(p_campaign_id uuid)
returns setof public.campaign_leads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_id uuid;
  v_workspace_id uuid;
begin
  -- Multi-tenant security check when called via authenticated user session
  if auth.uid() is not null then
    select workspace_id into v_workspace_id
    from public.campaigns
    where id = p_campaign_id
      and workspace_id in (select public.get_user_workspace_ids(auth.uid()));

    if v_workspace_id is null then
      return;
    end if;
  end if;

  -- Lock and claim exactly 1 pending lead ready for dispatch
  select id into v_lead_id
  from public.campaign_leads
  where campaign_id = p_campaign_id
    and status = 'pending'
    and (next_send_at is null or next_send_at <= now())
  order by next_send_at asc nulls first, created_at asc
  limit 1
  for update skip locked;

  if v_lead_id is null then
    return;
  end if;

  return query
  update public.campaign_leads
  set status = 'queued',
      updated_at = now()
  where id = v_lead_id
  returning *;
end;
$$;

grant execute on function public.claim_next_campaign_lead(uuid) to authenticated, service_role, postgres;
