-- Migration 017: Slice 15A — Credit-ready token metering + persisted AI tool-step progress
ALTER TABLE public.ai_agent_messages
  ADD COLUMN IF NOT EXISTS tokens_used jsonb NOT NULL DEFAULT '{"prompt":0,"completion":0,"total":0}'::jsonb,
  ADD COLUMN IF NOT EXISTS progress_steps jsonb NOT NULL DEFAULT '[]'::jsonb;
