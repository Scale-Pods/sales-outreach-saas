-- Slice 26A: Gemini Decision 1 Auto-Suppression Rules & Multi-Action Staging Storage

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS auto_suppress_crm_statuses text[] NOT NULL DEFAULT ARRAY['unsubscribe']::text[],
  ADD COLUMN IF NOT EXISTS auto_blocklist_on_suppress boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS stop_on_auto_reply boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stop_company_on_reply boolean NOT NULL DEFAULT false;

ALTER TABLE public.ai_agent_messages
  ADD COLUMN IF NOT EXISTS pending_actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS action_statuses jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Widen global_blocklist.reason constraint to permit auto_suppressed_by_gemini_decision_1:<intent>
ALTER TABLE public.global_blocklist
  DROP CONSTRAINT IF EXISTS global_blocklist_reason_check;

ALTER TABLE public.global_blocklist
  ADD CONSTRAINT global_blocklist_reason_check CHECK (
    reason = ANY (ARRAY['manual'::text, 'unsubscribed'::text, 'hard_bounce'::text])
    OR reason LIKE 'auto_suppressed_by_gemini_decision_1:%'
  );

-- Backfill existing single pending_action rows into pending_actions array cleanly
UPDATE public.ai_agent_messages
SET
  pending_actions = jsonb_build_array(pending_action),
  action_statuses = jsonb_build_array(COALESCE(action_status, 'pending'))
WHERE pending_action IS NOT NULL
  AND jsonb_array_length(pending_actions) = 0;

NOTIFY pgrst, 'reload schema';
