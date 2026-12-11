-- Migration 047: RFC 8058 Unsubscribe & Workspace Suppression Metadata
-- Extends existing public.global_blocklist (avoiding duplicate suppression tables)
-- and adds configurable fallback unsubscribe footer toggle on public.campaigns.

-- 1. Remove any case-insensitive duplicate rows before normalizing to lowercase
DELETE FROM public.global_blocklist a
USING public.global_blocklist b
WHERE a.workspace_id = b.workspace_id
  AND lower(trim(a.value)) = lower(trim(b.value))
  AND a.ctid > b.ctid;

-- 2. Add suppression tracking columns onto global_blocklist
ALTER TABLE public.global_blocklist
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS campaign_id uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz,
  ADD COLUMN IF NOT EXISTS resubscribed_at timestamptz;

ALTER TABLE public.global_blocklist
  DROP CONSTRAINT IF EXISTS global_blocklist_source_check;

ALTER TABLE public.global_blocklist
  ADD CONSTRAINT global_blocklist_source_check
  CHECK (source IS NULL OR source IN ('one_click_header', 'body_link', 'manual', 'import'));

-- 3. Normalize existing values & backfill source/timestamps
UPDATE public.global_blocklist
SET
  value = lower(trim(value)),
  unsubscribed_at = COALESCE(unsubscribed_at, created_at),
  source = COALESCE(
    source,
    CASE
      WHEN reason = 'one_click_unsubscribe' THEN 'one_click_header'
      WHEN reason = 'unsubscribed' THEN 'body_link'
      ELSE 'manual'
    END
  )
WHERE value <> lower(trim(value))
   OR unsubscribed_at IS NULL
   OR source IS NULL;

-- 4. Unique case-insensitive index & partial active-suppression index per workspace
CREATE UNIQUE INDEX IF NOT EXISTS idx_global_blocklist_ws_lower_value
  ON public.global_blocklist (workspace_id, lower(value));

CREATE INDEX IF NOT EXISTS idx_global_blocklist_active_lookup
  ON public.global_blocklist (workspace_id, lower(value))
  WHERE resubscribed_at IS NULL;

-- 5. Configurable body fallback unsubscribe footer setting on campaigns (additive, default true)
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS append_unsubscribe_footer boolean NOT NULL DEFAULT true;

NOTIFY pgrst, 'reload schema';
