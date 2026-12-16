-- 060: month-to-date AI spend for a workspace, added up in the database.
-- Before: the app read every ai_usage_log row for the month (up to 200,000) to add up spend.
-- After: one SQL sum. Same rules as lib/email/ai-budget.ts rowSpendUsd(): the row's cost_usd
-- when known; otherwise $1 per million input tokens (cached included) and $4 per million output
-- tokens; $0.01 for a call with no token counts. Only calls on ScalePods' own keys count.
-- Read-only function, server key only. Safe to run more than once.

CREATE OR REPLACE FUNCTION public.ai_workspace_spend_usd(
  p_workspace_id uuid,
  p_since timestamptz
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(
    CASE
      WHEN cost_usd IS NOT NULL THEN cost_usd
      WHEN COALESCE(input_tokens, 0) + COALESCE(cached_input_tokens, 0) + COALESCE(output_tokens, 0) = 0 THEN 0.01
      ELSE ((COALESCE(input_tokens, 0) + COALESCE(cached_input_tokens, 0)) * 1.0
            + COALESCE(output_tokens, 0) * 4.0) / 1000000
    END
  ), 0)
  FROM public.ai_usage_log
  WHERE workspace_id = p_workspace_id
    AND key_owner = 'platform'
    AND created_at >= p_since;
$$;

REVOKE ALL ON FUNCTION public.ai_workspace_spend_usd(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_workspace_spend_usd(uuid, timestamptz) TO service_role, postgres;

NOTIFY pgrst, 'reload schema';
