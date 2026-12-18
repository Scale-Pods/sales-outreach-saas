-- ============================================================================
-- Migration 066: Reply Agent writing settings + business days only
-- ============================================================================
-- Additive and idempotent. Existing agents keep their behaviour:
--   tone_preset 'professional' + reply_length 'concise' say the same thing the old
--   default prompt said ("concise, executive B2B tone, 2-4 sentences"), the two new
--   guidance boxes start empty (the engine then uses the old default rules), and
--   business_days_only starts off.
-- tone_instructions (style guidance) and custom_constraints (other rules) stay as
-- they are; the API caps them at 2000 characters for new saves.

ALTER TABLE public.workspace_agents
  ADD COLUMN IF NOT EXISTS tone_preset text NOT NULL DEFAULT 'professional',
  ADD COLUMN IF NOT EXISTS reply_length text NOT NULL DEFAULT 'concise',
  ADD COLUMN IF NOT EXISTS clarification_guidance text,
  ADD COLUMN IF NOT EXISTS handover_guidance text,
  ADD COLUMN IF NOT EXISTS business_days_only boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS business_timezone text;

ALTER TABLE public.workspace_agents
  DROP CONSTRAINT IF EXISTS workspace_agents_tone_preset_check;
ALTER TABLE public.workspace_agents
  ADD CONSTRAINT workspace_agents_tone_preset_check
  CHECK (tone_preset IN ('friendly', 'neutral', 'matter_of_fact', 'professional', 'humorous'));

ALTER TABLE public.workspace_agents
  DROP CONSTRAINT IF EXISTS workspace_agents_reply_length_check;
ALTER TABLE public.workspace_agents
  ADD CONSTRAINT workspace_agents_reply_length_check
  CHECK (reply_length IN ('concise', 'standard', 'thorough'));

-- NOT VALID + VALIDATE: existing rows are checked without a long write lock.
ALTER TABLE public.workspace_agents
  DROP CONSTRAINT IF EXISTS workspace_agents_guidance_length_check;
ALTER TABLE public.workspace_agents
  ADD CONSTRAINT workspace_agents_guidance_length_check
  CHECK (
    char_length(coalesce(clarification_guidance, '')) <= 2000
    AND char_length(coalesce(handover_guidance, '')) <= 2000
    AND char_length(coalesce(business_timezone, '')) <= 64
  ) NOT VALID;
ALTER TABLE public.workspace_agents
  VALIDATE CONSTRAINT workspace_agents_guidance_length_check;
