-- ==============================================================================
-- SLICE 4: UNIFIED INBOX (UNIBOX), REPLY & BOUNCE SYNC, CRM STATUS, & WEBHOOKS
-- ==============================================================================

-- 1. Extend campaign_leads with CRM status, notes, and lifecycle timestamps
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS crm_status text NOT NULL DEFAULT 'lead'
    CHECK (crm_status IN ('lead', 'interested', 'meeting_booked', 'won', 'out_of_office', 'wrong_person', 'not_interested')),
  ADD COLUMN IF NOT EXISTS crm_notes text,
  ADD COLUMN IF NOT EXISTS replied_at timestamptz,
  ADD COLUMN IF NOT EXISTS bounced_at timestamptz,
  ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz;

-- 2. Extend email_accounts with last_synced_at cursor for incremental polling
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;

-- 3. Create messages (Unified thread store across all mailboxes and campaigns)
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  email_account_id uuid NOT NULL REFERENCES public.email_accounts(id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  campaign_lead_id uuid REFERENCES public.campaign_leads(id) ON DELETE SET NULL,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  thread_key text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  from_email text NOT NULL,
  to_email text NOT NULL,
  subject text,
  body_html text,
  body_text text,
  message_id text NOT NULL,
  in_reply_to text,
  is_read boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_account_message UNIQUE (email_account_id, message_id)
);

-- 4. Create webhooks
CREATE TABLE IF NOT EXISTS public.webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL DEFAULT ARRAY['email.replied', 'lead.status_changed', 'email.bounced', 'email.unsubscribed'],
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Create webhook_deliveries
CREATE TABLE IF NOT EXISTS public.webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  webhook_id uuid NOT NULL REFERENCES public.webhooks(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status_code int,
  response_body text,
  delivered_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_messages_thread_lookup
  ON public.messages (workspace_id, thread_key, received_at ASC);

CREATE INDEX IF NOT EXISTS idx_messages_unread
  ON public.messages (workspace_id, is_read);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_lookup
  ON public.webhook_deliveries (webhook_id, delivered_at DESC);

CREATE INDEX IF NOT EXISTS idx_campaign_leads_crm
  ON public.campaign_leads (workspace_id, crm_status);

-- 7. Zero-arg overload for public.get_user_workspace_ids()
CREATE OR REPLACE FUNCTION public.get_user_workspace_ids()
RETURNS SETOF uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT public.get_user_workspace_ids((SELECT auth.uid()));
$$;

GRANT EXECUTE ON FUNCTION public.get_user_workspace_ids() TO authenticated, service_role, postgres;

-- 8. Enable Row Level Security (RLS) on all new tables
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_deliveries ENABLE ROW LEVEL SECURITY;

-- 9. Non-recursive tenant isolation policies reusing public.get_user_workspace_ids((select auth.uid()))
DROP POLICY IF EXISTS messages_tenant_isolation ON public.messages;
CREATE POLICY messages_tenant_isolation ON public.messages
  FOR ALL
  USING (workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid()))))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid()))));

DROP POLICY IF EXISTS webhooks_tenant_isolation ON public.webhooks;
CREATE POLICY webhooks_tenant_isolation ON public.webhooks
  FOR ALL
  USING (workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid()))))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid()))));

DROP POLICY IF EXISTS webhook_deliveries_tenant_isolation ON public.webhook_deliveries;
CREATE POLICY webhook_deliveries_tenant_isolation ON public.webhook_deliveries
  FOR ALL
  USING (workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid()))))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid()))));

-- 10. Explicit Grants
GRANT ALL ON TABLE public.messages TO authenticated, service_role, postgres;
GRANT ALL ON TABLE public.webhooks TO authenticated, service_role, postgres;
GRANT ALL ON TABLE public.webhook_deliveries TO authenticated, service_role, postgres;
