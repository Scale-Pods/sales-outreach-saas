-- ============================================================================
-- Migration 050: Allow 'reply_optout' in global_blocklist_source_check
-- ============================================================================
-- Additive & idempotent. Preserves every existing allowed source value on the
-- live DB ('one_click_header', 'body_link', 'manual', 'import') and adds
-- 'reply_optout' for reply-classifier-triggered opt-outs.

ALTER TABLE public.global_blocklist
  DROP CONSTRAINT IF EXISTS global_blocklist_source_check;

ALTER TABLE public.global_blocklist
  ADD CONSTRAINT global_blocklist_source_check
  CHECK (
    source IS NULL
    OR source = ANY (
      ARRAY[
        'one_click_header'::text,
        'body_link'::text,
        'manual'::text,
        'import'::text,
        'reply_optout'::text
      ]
    )
  );
