-- Phase 2: Composite Multi-Tenant Indexes for Unibox, CRM, Leads, Accounts & Cron Dispatch

CREATE INDEX IF NOT EXISTS idx_crm_tasks_ws_completed_due
  ON public.crm_tasks (workspace_id, completed, due_at, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_crm_deals_ws_updated_desc
  ON public.crm_deals (workspace_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_crm_deals_ws_value_updated
  ON public.crm_deals (workspace_id, value_cents DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_campaign_leads_ws_crm_updated
  ON public.campaign_leads (workspace_id, crm_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_campaign_leads_ws_campaign_status_next
  ON public.campaign_leads (workspace_id, campaign_id, status, next_send_at);

CREATE INDEX IF NOT EXISTS idx_email_accounts_ws_created_id
  ON public.email_accounts (workspace_id, created_at, id);

CREATE INDEX IF NOT EXISTS idx_leads_ws_esp_created
  ON public.leads (workspace_id, esp_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_ws_thread_created
  ON public.messages (workspace_id, thread_key, created_at DESC);

ANALYZE public.crm_tasks;
ANALYZE public.crm_deals;
ANALYZE public.campaign_leads;
ANALYZE public.email_accounts;
ANALYZE public.leads;
ANALYZE public.messages;

NOTIFY pgrst, 'reload schema';
