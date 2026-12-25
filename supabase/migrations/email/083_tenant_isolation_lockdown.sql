-- 083: tenant isolation. Closes writes that a signed-in user could make straight to the database with the
-- public API key, skipping the app. Safe to run before or after this release is deployed: the app already
-- writes these tables with the service key only. Safe to run more than once.

-- 1. Memberships and invites. "insert/update their own membership" only checked user_id, so any signed-in
--    user could add themselves to ANY workspace as owner, or move their row to another workspace.
drop policy if exists "Users can insert their own membership" on public.workspace_members;
drop policy if exists "Users can update their own membership" on public.workspace_members;
drop policy if exists "Users can delete their own membership" on public.workspace_members;
revoke insert, update, delete, truncate on public.workspace_members from anon, authenticated;
revoke insert, update, delete, truncate on public.workspace_invites from anon, authenticated;

-- 2. Balances, money records and data the server writes itself. Reading stays as before (row level security).
do $$
declare t text;
begin
  foreach t in array array[
    'workspace_ai_credits', 'ai_credit_ledger', 'workspace_credit_wallets', 'credit_transactions',
    'workspace_billing_profiles', 'workspace_subscriptions', 'workspace_quotas', 'workspace_invoices',
    'plan_limits', 'razorpay_webhook_events', 'rate_limit_buckets', 'worker_locks', 'workspace_credentials',
    'domain_dns_cache', 'domain_mx_cache', 'messages', 'email_tracking_events', 'tracking_links',
    'custom_tracking_domains', 'notification_recipients', 'unibox_thread_states', 'support_tickets',
    'support_messages', 'crm_deals', 'crm_tasks', 'crm_activities', 'deliverability_cycles'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;

-- A new verification job written by a client was verified without being charged.
-- (UPDATE is revoked in 084, after the release that stops using it.)
revoke insert, delete, truncate on public.verification_jobs from anon, authenticated;
revoke insert, delete, truncate on public.ai_reply_drafts from anon, authenticated;

-- 3. A row may only point at records of its own workspace. Without this a user could, for example, attach
--    another company's mailbox to their campaign (and send from it), or add a step to another campaign.
create or replace function public.require_same_workspace()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_ws uuid := (to_jsonb(new) ->> 'workspace_id')::uuid;
  v_ref uuid;
  v_other uuid;
  i int := 0;
begin
  -- arguments come in pairs: column on this row, table it points at
  while i < tg_nargs loop
    v_ref := (v_row ->> tg_argv[i])::uuid;
    if v_ref is not null then
      execute format('select workspace_id from public.%I where id = $1', tg_argv[i + 1]) into v_other using v_ref;
      if v_other is not null and v_other is distinct from v_ws then
        raise exception 'That % belongs to another workspace', tg_argv[i] using errcode = '42501';
      end if;
    end if;
    i := i + 2;
  end loop;
  return new;
end;
$$;
revoke all on function public.require_same_workspace() from public, anon, authenticated;

do $$
declare
  r record;
  v_cols text;
  v_args text;
begin
  for r in
    select * from (values
      ('campaign_accounts',      array['campaign_id','campaigns','email_account_id','email_accounts']),
      ('campaign_leads',         array['campaign_id','campaigns','lead_id','leads','assigned_account_id','email_accounts','subsequence_id','campaign_subsequences']),
      ('campaign_steps',         array['campaign_id','campaigns']),
      ('campaign_subsequences',  array['parent_campaign_id','campaigns']),
      ('campaigns',              array['whatsapp_connection_id','whatsapp_connections']),
      ('email_accounts',         array['custom_tracking_domain_id','custom_tracking_domains']),
      ('crm_deals',              array['lead_id','leads','campaign_lead_id','campaign_leads']),
      ('crm_tasks',              array['lead_id','leads','deal_id','crm_deals']),
      ('crm_activities',         array['deal_id','crm_deals']),
      ('agent_knowledge_files',  array['agent_id','workspace_agents']),
      ('ai_reply_drafts',        array['agent_id','workspace_agents','campaign_lead_id','campaign_leads','trigger_message_id','messages']),
      ('ai_agent_uploads',       array['session_id','ai_agent_sessions'])
    ) as x(tbl, pairs)
  loop
    if to_regclass('public.' || r.tbl) is null then continue; end if;
    select string_agg(quote_ident(c), ', ') into v_cols
    from (select r.pairs[g] as c from generate_series(1, array_length(r.pairs, 1), 2) g
          union all select 'workspace_id') s;
    select string_agg(quote_literal(p), ', ') into v_args from unnest(r.pairs) p;
    execute format('drop trigger if exists trg_same_workspace on public.%I', r.tbl);
    execute format(
      'create trigger trg_same_workspace before insert or update of %s on public.%I for each row execute function public.require_same_workspace(%s)',
      v_cols, r.tbl, v_args);
  end loop;
end $$;

-- Lead lists carry no workspace on the member row: compare the list's workspace with the lead's.
create or replace function public.require_same_workspace_list()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if (select workspace_id from public.lead_lists where id = new.list_id)
     is distinct from (select workspace_id from public.leads where id = new.lead_id) then
    raise exception 'That lead belongs to another workspace' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.require_same_workspace_list() from public, anon, authenticated;
drop trigger if exists trg_same_workspace on public.lead_list_members;
create trigger trg_same_workspace before insert or update on public.lead_list_members
  for each row execute function public.require_same_workspace_list();

-- 4. An uploaded file's row can only point inside its own workspace's folder in storage.
alter table public.ai_agent_uploads drop constraint if exists ai_agent_uploads_own_folder;
alter table public.ai_agent_uploads add constraint ai_agent_uploads_own_folder
  check (starts_with(storage_path, workspace_id::text || '/') and position('..' in storage_path) = 0) not valid;
