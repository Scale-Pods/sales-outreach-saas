-- Migration 005: Slice 5 AI Reply Copilot, Auto-Triage & Gmail History ID
-- Enforces strict multi-tenant Row Level Security via public.get_user_workspace_ids()

-- 1. Extend email_accounts with gmail_history_id for incremental sync cursor
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS gmail_history_id text;

-- 2. Workspace AI Settings (Company offer, tone, auto-triage & autopilot rules)
CREATE TABLE IF NOT EXISTS public.workspace_ai_settings (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  company_name text,
  offer_summary text,
  tone_guidelines text DEFAULT 'Concise, helpful, human B2B tone. No fluff.',
  booking_link text,
  auto_classify_enabled boolean DEFAULT true,
  classify_confidence_threshold numeric(3,2) DEFAULT 0.80,
  auto_reply_mode text NOT NULL DEFAULT 'draft_only' CHECK (auto_reply_mode IN ('off', 'draft_only', 'autopilot')),
  max_autopilot_replies_per_thread integer NOT NULL DEFAULT 1,
  updated_at timestamptz DEFAULT now()
);

-- 3. AI Reply Drafts (Pending, approved, discarded, or auto-sent replies per thread)
CREATE TABLE IF NOT EXISTS public.ai_reply_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  thread_key text NOT NULL,
  campaign_lead_id uuid REFERENCES public.campaign_leads(id) ON DELETE SET NULL,
  trigger_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  detected_intent text CHECK (detected_intent IN ('lead', 'interested', 'meeting_booked', 'won', 'out_of_office', 'wrong_person', 'not_interested')),
  confidence_score numeric(3,2),
  is_unsubscribe_intent boolean NOT NULL DEFAULT false,
  tone text DEFAULT 'concise',
  suggested_body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'edited', 'discarded', 'auto_sent')),
  model_used text,
  prompt_tokens integer,
  completion_tokens integer,
  created_at timestamptz DEFAULT now()
);

-- 4. Query Performance Indexes
CREATE INDEX IF NOT EXISTS idx_ai_drafts_thread_status ON public.ai_reply_drafts(workspace_id, thread_key, status);
CREATE INDEX IF NOT EXISTS idx_ai_drafts_lead ON public.ai_reply_drafts(campaign_lead_id);

-- 5. Enable Row Level Security (RLS)
ALTER TABLE public.workspace_ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_reply_drafts ENABLE ROW LEVEL SECURITY;

-- 6. Non-Recursive RLS Policies
DROP POLICY IF EXISTS "Users can manage their workspace AI settings" ON public.workspace_ai_settings;
CREATE POLICY "Users can manage their workspace AI settings"
  ON public.workspace_ai_settings
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Users can manage their workspace AI reply drafts" ON public.ai_reply_drafts;
CREATE POLICY "Users can manage their workspace AI reply drafts"
  ON public.ai_reply_drafts
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 7. Grant Permissions
GRANT ALL ON public.workspace_ai_settings TO authenticated, service_role, postgres;
GRANT ALL ON public.ai_reply_drafts TO authenticated, service_role, postgres;
