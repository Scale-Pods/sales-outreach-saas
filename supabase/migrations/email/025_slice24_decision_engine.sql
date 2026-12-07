-- Migration 025: Slice 24 Universal Gemini Decision 1 Pre-Sync & On-Demand Decision Engine

-- 1. Unibox inbound message triage telemetry
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS detected_intent text,
  ADD COLUMN IF NOT EXISTS ai_confidence numeric(5,4),
  ADD COLUMN IF NOT EXISTS urgency_score numeric(4,3),
  ADD COLUMN IF NOT EXISTS classifier_model text,
  ADD COLUMN IF NOT EXISTS triaged_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_messages_active_triage
  ON public.messages (workspace_id, direction, triaged_at)
  WHERE direction = 'inbound';

-- 2. Leads buyer role & ICP fit scoring
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS buyer_role text,
  ADD COLUMN IF NOT EXISTS icp_fit_score numeric(5,4),
  ADD COLUMN IF NOT EXISTS scored_at timestamptz;

-- 3. Campaigns pre-launch copy readiness audit
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS copy_readiness_score integer,
  ADD COLUMN IF NOT EXISTS copy_warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS copy_checked_at timestamptz;
