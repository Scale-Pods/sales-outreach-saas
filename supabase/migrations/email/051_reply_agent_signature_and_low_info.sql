-- ============================================================================
-- Migration 051: Reply Agent explicit signature & low-info reply policy
-- ============================================================================
-- Additive & idempotent.
-- 1. signature: explicit agent sign-off (takes precedence over sender display
--    name and workspace name; never defaults to platform brand).
-- 2. low_info_replies: 'review' (default, 1-line clarifying draft without link
--    and downgrades autopilot to review) | 'skip' (hold without drafting).

ALTER TABLE public.workspace_agents
  ADD COLUMN IF NOT EXISTS signature text,
  ADD COLUMN IF NOT EXISTS low_info_replies text NOT NULL DEFAULT 'review';

ALTER TABLE public.workspace_agents
  DROP CONSTRAINT IF EXISTS workspace_agents_low_info_replies_check;

ALTER TABLE public.workspace_agents
  ADD CONSTRAINT workspace_agents_low_info_replies_check
  CHECK (low_info_replies IN ('review', 'skip'));
