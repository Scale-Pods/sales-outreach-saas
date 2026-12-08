-- ====================================================================
-- Migration 043: Engine Parity, Scheduled Autopilot & Bounce Analytics
-- ====================================================================

-- 1. Campaign daily_limit & active date bounds (evaluated in campaigns.timezone)
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS daily_limit integer NULL,
  ADD COLUMN IF NOT EXISTS start_date date NULL,
  ADD COLUMN IF NOT EXISTS end_date date NULL;

ALTER TABLE public.campaigns
  DROP CONSTRAINT IF EXISTS campaigns_daily_limit_check;

ALTER TABLE public.campaigns
  ADD CONSTRAINT campaigns_daily_limit_check
  CHECK (daily_limit IS NULL OR daily_limit > 0);

-- 2. Scheduled autopilot send queue on ai_reply_drafts (reply_delay_minutes)
ALTER TABLE public.ai_reply_drafts
  ADD COLUMN IF NOT EXISTS scheduled_send_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS agent_id uuid NULL REFERENCES public.workspace_agents(id) ON DELETE SET NULL;

ALTER TABLE public.ai_reply_drafts
  DROP CONSTRAINT IF EXISTS ai_reply_drafts_status_check;

ALTER TABLE public.ai_reply_drafts
  ADD CONSTRAINT ai_reply_drafts_status_check
  CHECK (status IN ('pending', 'scheduled', 'approved', 'edited', 'discarded', 'auto_sent', 'cancelled', 'failed'));

CREATE INDEX IF NOT EXISTS idx_ai_reply_drafts_scheduled_due
  ON public.ai_reply_drafts (scheduled_send_at ASC)
  WHERE status = 'scheduled';

-- 3. Structured bounce classification columns on campaign_leads + auto_replied status
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS bounce_type text NULL,
  ADD COLUMN IF NOT EXISTS bounce_reason text NULL,
  ADD COLUMN IF NOT EXISTS smtp_code text NULL;

ALTER TABLE public.campaign_leads
  DROP CONSTRAINT IF EXISTS campaign_leads_status_check;

ALTER TABLE public.campaign_leads
  ADD CONSTRAINT campaign_leads_status_check
  CHECK (status IN ('pending', 'queued', 'sent', 'replied', 'auto_replied', 'bounced', 'unsubscribed', 'failed'));

ALTER TABLE public.campaign_leads
  DROP CONSTRAINT IF EXISTS campaign_leads_bounce_type_check;

ALTER TABLE public.campaign_leads
  ADD CONSTRAINT campaign_leads_bounce_type_check
  CHECK (bounce_type IS NULL OR bounce_type IN ('hard', 'soft', 'unknown'));

ALTER TABLE public.campaign_leads
  DROP CONSTRAINT IF EXISTS campaign_leads_bounce_reason_check;

ALTER TABLE public.campaign_leads
  ADD CONSTRAINT campaign_leads_bounce_reason_check
  CHECK (
    bounce_reason IS NULL
    OR bounce_reason IN (
      'invalid_recipient',
      'mailbox_disabled',
      'policy_blocked',
      'bad_domain',
      'routing_error',
      'other'
    )
  );

-- 4. Tenant-readable campaign_bounce_events table (records both hard and soft bounces)
CREATE TABLE IF NOT EXISTS public.campaign_bounce_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  campaign_lead_id uuid REFERENCES public.campaign_leads(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  email_account_id uuid REFERENCES public.email_accounts(id) ON DELETE SET NULL,
  lead_email text NOT NULL,
  sender_email text,
  step_order integer NOT NULL DEFAULT 1,
  bounce_type text NOT NULL CHECK (bounce_type IN ('hard', 'soft', 'unknown')),
  bounce_reason text NOT NULL CHECK (
    bounce_reason IN (
      'invalid_recipient',
      'mailbox_disabled',
      'policy_blocked',
      'bad_domain',
      'routing_error',
      'other'
    )
  ),
  smtp_code text,
  detail text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_campaign_bounce_events_campaign_occurred
  ON public.campaign_bounce_events (campaign_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_campaign_bounce_events_workspace
  ON public.campaign_bounce_events (workspace_id, occurred_at DESC);

ALTER TABLE public.campaign_bounce_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view campaign bounce events" ON public.campaign_bounce_events;
CREATE POLICY "Workspace members can view campaign bounce events"
  ON public.campaign_bounce_events
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

GRANT ALL ON TABLE public.campaign_bounce_events TO postgres, service_role;
GRANT SELECT ON TABLE public.campaign_bounce_events TO authenticated;

-- 5. Allow click-triggered subsequences
ALTER TABLE public.campaign_subsequences
  DROP CONSTRAINT IF EXISTS campaign_subsequences_trigger_type_check;

ALTER TABLE public.campaign_subsequences
  ADD CONSTRAINT campaign_subsequences_trigger_type_check
  CHECK (trigger_type IN ('crm_status', 'keyword', 'ooo_resume', 'click'));

NOTIFY pgrst, 'reload schema';
