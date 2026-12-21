-- 059: remember which step and which A/B variant each campaign email was (#13b).
-- Before: the dispatcher picked a variant at random and threw the choice away, so there were
-- no per-variant numbers. After: each outbound campaign message stores step_order and
-- variant_id, and campaign analytics shows sent / opened / replied per variant.
-- Old messages keep null in both columns (no backfill: the choice was never stored).
-- Additive only, no data is changed. Safe to run more than once.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS step_order integer,
  ADD COLUMN IF NOT EXISTS variant_id text;

CREATE INDEX IF NOT EXISTS idx_messages_campaign_step_variant
  ON public.messages (campaign_id, step_order, variant_id)
  WHERE direction = 'outbound' AND campaign_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
