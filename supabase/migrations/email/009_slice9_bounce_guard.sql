-- ====================================================================
-- Slice 9 Migration: Auto-Pause on High Bounce Rate (Campaign & Inbox)
-- ====================================================================

-- 1. Extend public.campaigns with user-configurable Bounce Guard controls
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS auto_pause_on_high_bounce boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS bounce_rate_threshold numeric(4,2) NOT NULL DEFAULT 2.00,
  ADD COLUMN IF NOT EXISTS min_sends_before_bounce_check integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS pause_reason text;

-- 2. Extend public.email_accounts with inbox-level Bounce Guard protection
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS auto_pause_on_high_bounce boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pause_reason text;

-- 3. Partial index for quickly surfacing auto-paused campaigns
CREATE INDEX IF NOT EXISTS idx_campaigns_pause_reason
  ON public.campaigns(workspace_id, status)
  WHERE pause_reason IS NOT NULL;
