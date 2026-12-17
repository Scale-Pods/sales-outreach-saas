-- Expect 0 rows after 063 is applied.
select 'no search_path: '||n.nspname||'.'||p.proname as problem
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where (n.nspname, p.proname) in (('public','handle_new_user'),('public','protect_billing_credit_balance'),('ops','block_audit_mutation'),
                                  ('public','email_domain'),('public','get_domain_max_accounts'),('public','is_blocked_consumer_domain'))
   and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
union all
select 'missing index '||x from unnest(array['idx_messages_lead_id','idx_messages_campaign_lead_id','idx_tracking_links_message_id',
  'idx_campaign_bounce_events_lead_id','idx_campaign_bounce_events_campaign_lead_id','idx_campaign_bounce_events_email_account_id',
  'idx_global_blocklist_lead_id','idx_lead_list_members_lead_id','idx_ai_reply_drafts_trigger_message_id','idx_crm_deals_lead_id',
  'idx_crm_deals_campaign_lead_id','idx_verification_jobs_campaign_id','idx_ai_agent_messages_workspace_id',
  'idx_webhook_deliveries_workspace_id','idx_campaign_leads_assigned_to_user_id','idx_crm_activities_workspace_id']) x
 where not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = x);
