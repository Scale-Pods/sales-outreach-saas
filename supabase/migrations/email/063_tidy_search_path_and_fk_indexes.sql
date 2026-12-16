-- Migration 063: database tidy-up from the 16 Dec production advisor review (no behaviour change).
--
-- 1. Fixed search_path on the email/platform functions that had none (advisor: function_search_path_mutable).
--    handle_new_user runs with owner rights on every sign-up, so a fixed path matters most there.
--    Every function below already names its tables with a schema, so an empty path changes nothing.
--    Voice functions are left alone (voice is owned elsewhere).
-- 2. Indexes on the foreign keys that the app looks up or that a delete has to scan (advisor:
--    unindexed_foreign_keys). Tables are small today, so plain CREATE INDEX is quick; IF NOT EXISTS makes it rerun-safe.
-- Idempotent: safe to run twice.

ALTER FUNCTION public.handle_new_user() SET search_path = '';
ALTER FUNCTION public.protect_billing_credit_balance() SET search_path = '';
ALTER FUNCTION ops.block_audit_mutation() SET search_path = '';
ALTER FUNCTION public.email_domain(text) SET search_path = '';
ALTER FUNCTION public.get_domain_max_accounts(text) SET search_path = '';
ALTER FUNCTION public.is_blocked_consumer_domain(text) SET search_path = '';

CREATE INDEX IF NOT EXISTS idx_messages_lead_id ON public.messages (lead_id);
CREATE INDEX IF NOT EXISTS idx_messages_campaign_lead_id ON public.messages (campaign_lead_id);
CREATE INDEX IF NOT EXISTS idx_tracking_links_message_id ON public.tracking_links (message_id);
CREATE INDEX IF NOT EXISTS idx_campaign_bounce_events_lead_id ON public.campaign_bounce_events (lead_id);
CREATE INDEX IF NOT EXISTS idx_campaign_bounce_events_campaign_lead_id ON public.campaign_bounce_events (campaign_lead_id);
CREATE INDEX IF NOT EXISTS idx_campaign_bounce_events_email_account_id ON public.campaign_bounce_events (email_account_id);
CREATE INDEX IF NOT EXISTS idx_global_blocklist_lead_id ON public.global_blocklist (lead_id);
CREATE INDEX IF NOT EXISTS idx_lead_list_members_lead_id ON public.lead_list_members (lead_id);
CREATE INDEX IF NOT EXISTS idx_ai_reply_drafts_trigger_message_id ON public.ai_reply_drafts (trigger_message_id);
CREATE INDEX IF NOT EXISTS idx_crm_deals_lead_id ON public.crm_deals (lead_id);
CREATE INDEX IF NOT EXISTS idx_crm_deals_campaign_lead_id ON public.crm_deals (campaign_lead_id);
CREATE INDEX IF NOT EXISTS idx_verification_jobs_campaign_id ON public.verification_jobs (campaign_id);
CREATE INDEX IF NOT EXISTS idx_ai_agent_messages_workspace_id ON public.ai_agent_messages (workspace_id);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_workspace_id ON public.webhook_deliveries (workspace_id);
CREATE INDEX IF NOT EXISTS idx_campaign_leads_assigned_to_user_id ON public.campaign_leads (assigned_to_user_id);
CREATE INDEX IF NOT EXISTS idx_crm_activities_workspace_id ON public.crm_activities (workspace_id);
