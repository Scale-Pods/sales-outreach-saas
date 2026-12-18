-- 074: database speed fixes.
-- Row rules read the signed-in user once per query, overlapping rules are merged,
-- service-role-only rules go (that key skips row rules), and six unused indexes on
-- often-written tables go. Safe to run more than once.
--
-- Check afterwards with scripts/sql/verify_074_checks.sql (no rows means applied).

begin;

-- 1. Read the signed-in user once per query, not once per row: auth.uid() inside (select ...).
--    Member rules also move from every role to signed-in users only; visitors never matched them.
drop policy if exists "Workspace members manage crm_activities" on public.crm_activities;
create policy "Workspace members manage crm_activities" on public.crm_activities
  for all to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = crm_activities.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ))
  with check (exists (
      select 1 from public.workspaces w
      where w.id = crm_activities.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members manage crm_deals" on public.crm_deals;
create policy "Workspace members manage crm_deals" on public.crm_deals
  for all to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = crm_deals.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ))
  with check (exists (
      select 1 from public.workspaces w
      where w.id = crm_deals.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members manage crm_tasks" on public.crm_tasks;
create policy "Workspace members manage crm_tasks" on public.crm_tasks
  for all to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = crm_tasks.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ))
  with check (exists (
      select 1 from public.workspaces w
      where w.id = crm_tasks.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members manage unibox_thread_states" on public.unibox_thread_states;
create policy "Workspace members manage unibox_thread_states" on public.unibox_thread_states
  for all to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = unibox_thread_states.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ))
  with check (exists (
      select 1 from public.workspaces w
      where w.id = unibox_thread_states.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members select workspace_audit_logs" on public.workspace_audit_logs;
create policy "Workspace members select workspace_audit_logs" on public.workspace_audit_logs
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_audit_logs.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members view own AI credits" on public.workspace_ai_credits;
create policy "Workspace members view own AI credits" on public.workspace_ai_credits
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_ai_credits.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members view own AI credit ledger" on public.ai_credit_ledger;
create policy "Workspace members view own AI credit ledger" on public.ai_credit_ledger
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = ai_credit_ledger.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members view own invoices" on public.workspace_invoices;
create policy "Workspace members view own invoices" on public.workspace_invoices
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_invoices.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members view own subscription" on public.workspace_subscriptions;
create policy "Workspace members view own subscription" on public.workspace_subscriptions
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_subscriptions.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members view billing profile" on public.workspace_billing_profiles;
create policy "Workspace members view billing profile" on public.workspace_billing_profiles
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_billing_profiles.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace owners insert billing profile" on public.workspace_billing_profiles;
create policy "Workspace owners insert billing profile" on public.workspace_billing_profiles
  for insert to authenticated
  with check (exists (
      select 1 from public.workspaces w
      where w.id = workspace_billing_profiles.workspace_id and w.owner_id = (select auth.uid())
    ));
drop policy if exists "Workspace owners update billing profile" on public.workspace_billing_profiles;
create policy "Workspace owners update billing profile" on public.workspace_billing_profiles
  for update to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_billing_profiles.workspace_id and w.owner_id = (select auth.uid())
    ))
  with check (exists (
      select 1 from public.workspaces w
      where w.id = workspace_billing_profiles.workspace_id and w.owner_id = (select auth.uid())
    ));
drop policy if exists "Workspace owners and admins can manage workspace invites" on public.workspace_invites;
create policy "Workspace owners and admins can manage workspace invites" on public.workspace_invites
  for all to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = workspace_invites.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())
                          and wm.role = any (array['owner', 'admin'])))
    ))
  with check (exists (
      select 1 from public.workspaces w
      where w.id = workspace_invites.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())
                          and wm.role = any (array['owner', 'admin'])))
    ));
drop policy if exists "Users can manage own profile" on public.user_profiles;
create policy "Users can manage own profile" on public.user_profiles
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "Workspace members can manage own ai agent sessions" on public.ai_agent_sessions;
create policy "Workspace members can manage own ai agent sessions" on public.ai_agent_sessions
  for all to authenticated
  using (workspace_id in (select public.get_user_workspace_ids()) and user_id = (select auth.uid()))
  with check (workspace_id in (select public.get_user_workspace_ids()) and user_id = (select auth.uid()));
drop policy if exists "Users can manage own workspace uploads" on public.ai_agent_uploads;
create policy "Users can manage own workspace uploads" on public.ai_agent_uploads
  for all to authenticated
  using (workspace_id in (select public.get_user_workspace_ids()) and user_id = (select auth.uid()))
  with check (workspace_id in (select public.get_user_workspace_ids()) and user_id = (select auth.uid()));
drop policy if exists "Workspace members can manage own ai agent messages" on public.ai_agent_messages;
create policy "Workspace members can manage own ai agent messages" on public.ai_agent_messages
  for all to authenticated
  using (workspace_id in (select public.get_user_workspace_ids())
    and exists (select 1 from public.ai_agent_sessions s
                where s.id = ai_agent_messages.session_id
                  and s.workspace_id = ai_agent_messages.workspace_id
                  and s.user_id = (select auth.uid())))
  with check (workspace_id in (select public.get_user_workspace_ids())
    and exists (select 1 from public.ai_agent_sessions s
                where s.id = ai_agent_messages.session_id
                  and s.workspace_id = ai_agent_messages.workspace_id
                  and s.user_id = (select auth.uid())));
drop policy if exists "Workspace members read own AI feedback" on public.ai_message_feedback;
create policy "Workspace members read own AI feedback" on public.ai_message_feedback
  for select to authenticated
  using (user_id = (select auth.uid()) and exists (
      select 1 from public.workspaces w
      where w.id = ai_message_feedback.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members insert own AI feedback" on public.ai_message_feedback;
create policy "Workspace members insert own AI feedback" on public.ai_message_feedback
  for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
      select 1 from public.workspaces w
      where w.id = ai_message_feedback.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members update own AI feedback" on public.ai_message_feedback;
create policy "Workspace members update own AI feedback" on public.ai_message_feedback
  for update to authenticated
  using (user_id = (select auth.uid()) and exists (
      select 1 from public.workspaces w
      where w.id = ai_message_feedback.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ))
  with check (user_id = (select auth.uid()) and exists (
      select 1 from public.workspaces w
      where w.id = ai_message_feedback.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));

-- 2. Lead Discovery jobs and provider runs: the server writes these with its own key,
--    so members only need to read them. This also stops a member writing fake job rows.
drop policy if exists "Workspace members manage lead_gen_jobs" on public.lead_gen_jobs;
drop policy if exists "Workspace members view lead_gen_jobs" on public.lead_gen_jobs;
create policy "Workspace members view lead_gen_jobs" on public.lead_gen_jobs
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = lead_gen_jobs.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));
drop policy if exists "Workspace members manage lead_gen_provider_runs" on public.lead_gen_provider_runs;
drop policy if exists "Workspace members view lead_gen_provider_runs" on public.lead_gen_provider_runs;
create policy "Workspace members view lead_gen_provider_runs" on public.lead_gen_provider_runs
  for select to authenticated
  using (exists (
      select 1 from public.workspaces w
      where w.id = lead_gen_provider_runs.workspace_id
        and (w.owner_id = (select auth.uid())
             or exists (select 1 from public.workspace_members wm
                        where wm.workspace_id = w.id and wm.user_id = (select auth.uid())))
    ));

-- 3. Service-role-only rules. The server's key skips row rules anyway, so these only cost
--    a check on every query by everyone else. No one else gains access when they go.
drop policy if exists "service_role_only_rate_limits" on public.rate_limit_buckets;
drop policy if exists "Service role manages razorpay_webhook_events" on public.razorpay_webhook_events;
drop policy if exists "Service role manages worker_locks" on public.worker_locks;
drop policy if exists "Service role manages workspace_billing_profiles" on public.workspace_billing_profiles;
drop policy if exists "Service role manages workspace_invoices" on public.workspace_invoices;
drop policy if exists "Service role manages workspace_subscriptions" on public.workspace_subscriptions;

-- 4. Two rules giving the same access: keep one.
drop policy if exists "Users can view workspace custom tracking domains" on public.custom_tracking_domains;
drop policy if exists "Users can view workspace tracking links" on public.tracking_links;
drop policy if exists "Workspace members can view notification recipients" on public.notification_recipients;
-- The MX cache is shared by every workspace and only the server writes it, so signed-in
-- users keep read access and lose the write rule that let anyone change it.
drop policy if exists "Authenticated users can write domain mx cache" on public.domain_mx_cache;

-- 5. Indexes nothing has used since the stats were reset on 2026-11-13, on tables written often.
--    Each is covered by another index or by a query the app no longer runs.
--    Indexes behind foreign keys and behind features built this week stay.
drop index if exists public.idx_email_tracking_events_human;
drop index if exists public.email_tracking_events_ws_campaign_type_idx;
drop index if exists public.idx_analytics_events_user;
drop index if exists public.idx_analytics_events_visitor;
drop index if exists public.idx_global_blocklist_active_lookup;
drop index if exists ops.idx_ops_send_attempts_status_created;

commit;
