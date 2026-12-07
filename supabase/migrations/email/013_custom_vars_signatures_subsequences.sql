-- Migration 013: Custom Variables, Per-Inbox Signatures & Campaign Subsequences (Slice 10)

-- 1. Custom variables JSONB on leads
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS custom_variables jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Per-inbox HTML signatures & sender identity on email_accounts
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS signature_html text,
  ADD COLUMN IF NOT EXISTS sender_first_name text,
  ADD COLUMN IF NOT EXISTS sender_last_name text;

-- 3. Campaign Subsequences
CREATE TABLE IF NOT EXISTS public.campaign_subsequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  parent_campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'paused')),
  trigger_type text NOT NULL CHECK (trigger_type IN ('crm_status', 'keyword', 'ooo_resume')),
  trigger_crm_statuses text[] NOT NULL DEFAULT '{}'::text[],
  trigger_keywords text[] NOT NULL DEFAULT '{}'::text[],
  delay_days integer NOT NULL DEFAULT 0,
  delay_hours integer NOT NULL DEFAULT 0,
  delay_minutes integer NOT NULL DEFAULT 0,
  subject text,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_campaign_subsequences_parent
  ON public.campaign_subsequences (parent_campaign_id, status);

CREATE INDEX IF NOT EXISTS idx_campaign_subsequences_workspace
  ON public.campaign_subsequences (workspace_id);

ALTER TABLE public.campaign_subsequences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage campaign subsequences" ON public.campaign_subsequences;
CREATE POLICY "Workspace members can manage campaign subsequences"
  ON public.campaign_subsequences
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 4. Track entered subsequence on campaign_leads
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS subsequence_id uuid REFERENCES public.campaign_subsequences(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_campaign_leads_subsequence
  ON public.campaign_leads (subsequence_id) WHERE subsequence_id IS NOT NULL;
