-- A small copy of the live tables, grants and policies that 083 to 085 touch. Throwaway database only.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;

create table public.workspaces(id uuid primary key default gen_random_uuid(), name text, owner_id uuid, created_at timestamptz default now(), plan_id text);
create table public.workspace_members(workspace_id uuid references public.workspaces, user_id uuid, role text default 'member', primary key (workspace_id, user_id));
create table public.workspace_invites(id uuid primary key default gen_random_uuid(), workspace_id uuid, email text, role text, token text);
create table public.workspace_credit_wallets(workspace_id uuid primary key, balance int);
create table public.verification_jobs(id uuid primary key default gen_random_uuid(), workspace_id uuid, status text);
create table public.ai_reply_drafts(id uuid primary key default gen_random_uuid(), workspace_id uuid, agent_id uuid, campaign_lead_id uuid, trigger_message_id uuid);
create table public.leads(id uuid primary key, workspace_id uuid);
create table public.campaigns(id uuid primary key, workspace_id uuid, whatsapp_connection_id uuid);
create table public.whatsapp_connections(id uuid primary key, workspace_id uuid);
create table public.email_accounts(id uuid primary key, workspace_id uuid, custom_tracking_domain_id uuid);
create table public.custom_tracking_domains(id uuid primary key, workspace_id uuid);
create table public.campaign_accounts(campaign_id uuid, email_account_id uuid, workspace_id uuid);
create table public.campaign_subsequences(id uuid primary key, workspace_id uuid, parent_campaign_id uuid);
create table public.campaign_leads(id uuid primary key default gen_random_uuid(), workspace_id uuid, campaign_id uuid, lead_id uuid, assigned_account_id uuid, subsequence_id uuid, status text);
create table public.campaign_steps(id uuid primary key default gen_random_uuid(), workspace_id uuid, campaign_id uuid);
create table public.crm_deals(id uuid primary key default gen_random_uuid(), workspace_id uuid, lead_id uuid, campaign_lead_id uuid);
create table public.crm_tasks(id uuid primary key default gen_random_uuid(), workspace_id uuid, lead_id uuid, deal_id uuid);
create table public.crm_activities(id uuid primary key default gen_random_uuid(), workspace_id uuid, deal_id uuid);
create table public.workspace_agents(id uuid primary key, workspace_id uuid);
create table public.agent_knowledge_files(id uuid primary key default gen_random_uuid(), workspace_id uuid, agent_id uuid);
create table public.messages(id uuid primary key default gen_random_uuid(), workspace_id uuid);
create table public.ai_agent_sessions(id uuid primary key, workspace_id uuid);
create table public.ai_agent_uploads(id uuid primary key default gen_random_uuid(), workspace_id uuid, session_id uuid, storage_path text);
create table public.lead_lists(id uuid primary key, workspace_id uuid);
create table public.lead_list_members(list_id uuid, lead_id uuid);
create table public.workspace_subscriptions(workspace_id uuid primary key, plan_slug text, subscription_status text, razorpay_subscription_id text, current_period_start timestamptz, current_period_end timestamptz);
create table public.workspace_quotas(workspace_id uuid primary key, monthly_sends_used int not null default 0, cycle_resets_at timestamptz not null default now(), updated_at timestamptz default now());

grant usage on schema public, auth to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;

-- live policies on memberships and workspaces
alter table public.workspace_members enable row level security;
create policy "Users can view their own memberships" on public.workspace_members for select using (user_id = auth.uid());
create policy "Users can insert their own membership" on public.workspace_members for insert with check (user_id = auth.uid());
create policy "Users can update their own membership" on public.workspace_members for update using (user_id = auth.uid());
create policy "Users can delete their own membership" on public.workspace_members for delete using (user_id = auth.uid());
alter table public.workspaces enable row level security;
create policy "view" on public.workspaces for select using (owner_id = auth.uid() or id in (select workspace_id from public.workspace_members where user_id = auth.uid()));
create policy "create own" on public.workspaces for insert with check (owner_id = auth.uid());

-- two customers
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into public.workspaces(id, name, owner_id) values
  ('a0000000-0000-0000-0000-000000000000','A','00000000-0000-0000-0000-00000000000a'),
  ('b0000000-0000-0000-0000-000000000000','B','00000000-0000-0000-0000-00000000000b');
insert into public.workspace_members values
  ('a0000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000000a','owner'),
  ('b0000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000000b','owner');
insert into public.leads values ('a1000000-0000-0000-0000-000000000000','a0000000-0000-0000-0000-000000000000'), ('b1000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000');
insert into public.campaigns(id, workspace_id) values ('a2000000-0000-0000-0000-000000000000','a0000000-0000-0000-0000-000000000000'), ('b2000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000');
insert into public.email_accounts(id, workspace_id) values ('a3000000-0000-0000-0000-000000000000','a0000000-0000-0000-0000-000000000000'), ('b3000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000');
insert into public.lead_lists values ('a4000000-0000-0000-0000-000000000000','a0000000-0000-0000-0000-000000000000');
