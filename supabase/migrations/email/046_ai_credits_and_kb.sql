-- Migration 046: ScalePods AI Credits Ledger, Help Knowledge Base & Message Feedback
-- Strictly additive. Zero client write access on credit/KB tables; atomic SECURITY DEFINER RPCs for service_role.

-- 1. Workspace AI Credits Balance & Quota State
CREATE TABLE IF NOT EXISTS public.workspace_ai_credits (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  plan_tier text NOT NULL DEFAULT 'starter',
  balance numeric(12,2) NOT NULL DEFAULT 100.00 CHECK (balance >= 0),
  reserved numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (reserved >= 0),
  monthly_allowance numeric(12,2) NOT NULL DEFAULT 100.00 CHECK (monthly_allowance >= 0),
  free_chat_count_today int NOT NULL DEFAULT 0 CHECK (free_chat_count_today >= 0),
  free_chat_reset_at timestamptz NOT NULL DEFAULT date_trunc('day', now() + interval '1 day'),
  next_monthly_reset_at timestamptz NOT NULL DEFAULT (now() + interval '1 month'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Immutable AI Credit Ledger (No raw prompts, emails, or lead PII)
CREATE TABLE IF NOT EXISTS public.ai_credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id),
  conversation_id text,
  message_id text,
  idempotency_key text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('free_chat','metered_agent','external_tool','refund','adjustment','topup','monthly_reset')),
  status text NOT NULL CHECK (status IN ('reserved','settled','released','refunded')),
  reserved_amount numeric(10,2) NOT NULL DEFAULT 0.00,
  credits_delta numeric(10,2) NOT NULL DEFAULT 0.00,
  provider_cost_usd numeric(12,6) NOT NULL DEFAULT 0,
  input_tokens int NOT NULL DEFAULT 0,
  cached_input_tokens int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  reasoning_tokens int NOT NULL DEFAULT 0,
  tool_summary jsonb NOT NULL DEFAULT '[]'::jsonb,
  model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_workspace_created
  ON public.ai_credit_ledger (workspace_id, created_at DESC);

-- 3. Dynamic Help Knowledge Base Articles (read-only for authenticated users)
CREATE TABLE IF NOT EXISTS public.help_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  title text NOT NULL,
  category text NOT NULL,
  summary text NOT NULL,
  content_md text NOT NULL,
  app_route text,
  tags text[] NOT NULL DEFAULT '{}',
  is_published boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. AI Message Feedback (strictly scoped to active workspace member & author)
CREATE TABLE IF NOT EXISTS public.ai_message_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id text NOT NULL,
  message_id text NOT NULL,
  rating text NOT NULL CHECK (rating IN ('up','down')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_message_feedback_workspace_created
  ON public.ai_message_feedback (workspace_id, created_at DESC);

-- Enable RLS on all 4 tables
ALTER TABLE public.workspace_ai_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_message_feedback ENABLE ROW LEVEL SECURITY;

-- Table-level privilege hardening (zero client write bypass on credits & KB)
REVOKE ALL ON public.workspace_ai_credits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.workspace_ai_credits TO authenticated;
GRANT ALL ON public.workspace_ai_credits TO service_role;

REVOKE ALL ON public.ai_credit_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ai_credit_ledger TO authenticated;
GRANT ALL ON public.ai_credit_ledger TO service_role;

REVOKE ALL ON public.help_articles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.help_articles TO authenticated;
GRANT ALL ON public.help_articles TO service_role;

REVOKE ALL ON public.ai_message_feedback FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_message_feedback TO authenticated;
GRANT ALL ON public.ai_message_feedback TO service_role;

-- RLS Policies: workspace_ai_credits (SELECT only for workspace owner/members; service_role manages)
DROP POLICY IF EXISTS "Workspace members view own AI credits" ON public.workspace_ai_credits;
CREATE POLICY "Workspace members view own AI credits"
  ON public.workspace_ai_credits
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_ai_credits.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Service role manages workspace_ai_credits" ON public.workspace_ai_credits;
CREATE POLICY "Service role manages workspace_ai_credits"
  ON public.workspace_ai_credits
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- RLS Policies: ai_credit_ledger (SELECT only for workspace owner/members; service_role manages)
DROP POLICY IF EXISTS "Workspace members view own AI credit ledger" ON public.ai_credit_ledger;
CREATE POLICY "Workspace members view own AI credit ledger"
  ON public.ai_credit_ledger
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = ai_credit_ledger.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Service role manages ai_credit_ledger" ON public.ai_credit_ledger;
CREATE POLICY "Service role manages ai_credit_ledger"
  ON public.ai_credit_ledger
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- RLS Policies: help_articles (SELECT published for authenticated; service_role manages)
DROP POLICY IF EXISTS "Authenticated users read published help articles" ON public.help_articles;
CREATE POLICY "Authenticated users read published help articles"
  ON public.help_articles
  FOR SELECT
  TO authenticated
  USING (is_published = true);

DROP POLICY IF EXISTS "Service role manages help_articles" ON public.help_articles;
CREATE POLICY "Service role manages help_articles"
  ON public.help_articles
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- RLS Policies: ai_message_feedback (SELECT/INSERT/UPDATE scoped to user_id = auth.uid() AND workspace member)
DROP POLICY IF EXISTS "Workspace members read own AI feedback" ON public.ai_message_feedback;
CREATE POLICY "Workspace members read own AI feedback"
  ON public.ai_message_feedback
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = ai_message_feedback.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Workspace members insert own AI feedback" ON public.ai_message_feedback;
CREATE POLICY "Workspace members insert own AI feedback"
  ON public.ai_message_feedback
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = ai_message_feedback.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Workspace members update own AI feedback" ON public.ai_message_feedback;
CREATE POLICY "Workspace members update own AI feedback"
  ON public.ai_message_feedback
  FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = ai_message_feedback.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  )
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = ai_message_feedback.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Service role manages ai_message_feedback" ON public.ai_message_feedback;
CREATE POLICY "Service role manages ai_message_feedback"
  ON public.ai_message_feedback
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Atomic SECURITY DEFINER RPCs (strict search_path; revoked from PUBLIC/anon/authenticated)

-- 1. Lazy idempotent initializer for workspace AI credits
CREATE OR REPLACE FUNCTION public.ensure_workspace_ai_credits(
  p_workspace_id uuid,
  p_default_allowance numeric DEFAULT 100.00
)
RETURNS public.workspace_ai_credits
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_allowance numeric(12,2);
  v_row public.workspace_ai_credits;
BEGIN
  v_allowance := ROUND(GREATEST(COALESCE(p_default_allowance, 100.00), 0)::numeric, 2);

  INSERT INTO public.workspace_ai_credits (
    workspace_id,
    plan_tier,
    balance,
    reserved,
    monthly_allowance
  )
  VALUES (
    p_workspace_id,
    CASE
      WHEN v_allowance >= 2000 THEN 'scale'
      WHEN v_allowance >= 500 THEN 'growth'
      ELSE 'starter'
    END,
    v_allowance,
    0.00,
    v_allowance
  )
  ON CONFLICT (workspace_id) DO NOTHING;

  SELECT * INTO v_row
  FROM public.workspace_ai_credits
  WHERE workspace_id = p_workspace_id;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_workspace_ai_credits(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_workspace_ai_credits(uuid, numeric) TO service_role;

-- 2. Atomic idempotent credit reservation
CREATE OR REPLACE FUNCTION public.reserve_ai_credits(
  p_workspace_id uuid,
  p_user_id uuid,
  p_idempotency_key text,
  p_conversation_id text,
  p_message_id text,
  p_estimated_max numeric,
  p_model text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_est numeric(10,2);
  v_credits public.workspace_ai_credits;
  v_existing public.ai_credit_ledger;
  v_available numeric(12,2);
  v_ledger_id uuid;
BEGIN
  IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_IDEMPOTENCY_KEY');
  END IF;

  v_est := ROUND(GREATEST(COALESCE(p_estimated_max, 0), 0)::numeric, 2);

  PERFORM public.ensure_workspace_ai_credits(p_workspace_id, 100.00);

  SELECT * INTO v_credits
  FROM public.workspace_ai_credits
  WHERE workspace_id = p_workspace_id
  FOR UPDATE;

  SELECT * INTO v_existing
  FROM public.ai_credit_ledger
  WHERE workspace_id = p_workspace_id
    AND idempotency_key = p_idempotency_key;

  IF FOUND THEN
    v_available := GREATEST(v_credits.balance - v_credits.reserved, 0);
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'code', 'IDEMPOTENT_REPLAY',
      'ledger_id', v_existing.id,
      'status', v_existing.status,
      'reserved_amount', v_existing.reserved_amount,
      'balance', v_credits.balance,
      'reserved', v_credits.reserved,
      'available', v_available
    );
  END IF;

  v_available := v_credits.balance - v_credits.reserved;
  IF v_available < v_est THEN
    RETURN jsonb_build_object(
      'ok', false,
      'idempotent', false,
      'code', 'INSUFFICIENT_CREDITS',
      'balance', v_credits.balance,
      'reserved', v_credits.reserved,
      'available', GREATEST(v_available, 0),
      'required', v_est
    );
  END IF;

  UPDATE public.workspace_ai_credits
  SET
    reserved = reserved + v_est,
    updated_at = now()
  WHERE workspace_id = p_workspace_id
  RETURNING * INTO v_credits;

  INSERT INTO public.ai_credit_ledger (
    workspace_id,
    user_id,
    conversation_id,
    message_id,
    idempotency_key,
    tier,
    status,
    reserved_amount,
    credits_delta,
    model
  )
  VALUES (
    p_workspace_id,
    p_user_id,
    p_conversation_id,
    p_message_id,
    p_idempotency_key,
    'metered_agent',
    'reserved',
    v_est,
    0.00,
    p_model
  )
  RETURNING id INTO v_ledger_id;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'code', 'RESERVED',
    'ledger_id', v_ledger_id,
    'status', 'reserved',
    'reserved_amount', v_est,
    'balance', v_credits.balance,
    'reserved', v_credits.reserved,
    'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_ai_credits(uuid, uuid, text, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_credits(uuid, uuid, text, text, text, numeric, text) TO service_role;

-- 3. Atomic idempotent credit settlement
CREATE OR REPLACE FUNCTION public.settle_ai_credits(
  p_workspace_id uuid,
  p_idempotency_key text,
  p_actual_credits numeric,
  p_provider_cost_usd numeric,
  p_input_tokens int,
  p_cached_tokens int,
  p_output_tokens int,
  p_reasoning_tokens int,
  p_tool_summary jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_credits public.workspace_ai_credits;
  v_ledger public.ai_credit_ledger;
  v_release numeric(10,2);
  v_charge numeric(10,2);
  v_tools jsonb;
BEGIN
  SELECT * INTO v_credits
  FROM public.workspace_ai_credits
  WHERE workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'WORKSPACE_CREDITS_NOT_FOUND');
  END IF;

  SELECT * INTO v_ledger
  FROM public.ai_credit_ledger
  WHERE workspace_id = p_workspace_id
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'RESERVATION_NOT_FOUND');
  END IF;

  IF v_ledger.status = 'settled' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'code', 'ALREADY_SETTLED',
      'ledger_id', v_ledger.id,
      'status', 'settled',
      'credits_delta', v_ledger.credits_delta,
      'balance', v_credits.balance,
      'reserved', v_credits.reserved,
      'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
    );
  END IF;

  IF v_ledger.status = 'released' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'idempotent', false,
      'code', 'ALREADY_RELEASED',
      'ledger_id', v_ledger.id,
      'status', 'released',
      'balance', v_credits.balance,
      'reserved', v_credits.reserved,
      'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
    );
  END IF;

  v_release := ROUND(LEAST(GREATEST(v_ledger.reserved_amount, 0), v_credits.reserved)::numeric, 2);
  v_charge := ROUND(LEAST(GREATEST(COALESCE(p_actual_credits, 0), 0), v_credits.balance)::numeric, 2);
  v_tools := CASE
    WHEN p_tool_summary IS NOT NULL AND jsonb_typeof(p_tool_summary) = 'array' THEN p_tool_summary
    ELSE '[]'::jsonb
  END;

  UPDATE public.workspace_ai_credits
  SET
    reserved = GREATEST(reserved - v_release, 0),
    balance = GREATEST(balance - v_charge, 0),
    updated_at = now()
  WHERE workspace_id = p_workspace_id
  RETURNING * INTO v_credits;

  UPDATE public.ai_credit_ledger
  SET
    status = 'settled',
    credits_delta = -v_charge,
    provider_cost_usd = GREATEST(COALESCE(p_provider_cost_usd, 0), 0),
    input_tokens = GREATEST(COALESCE(p_input_tokens, 0), 0),
    cached_input_tokens = GREATEST(COALESCE(p_cached_tokens, 0), 0),
    output_tokens = GREATEST(COALESCE(p_output_tokens, 0), 0),
    reasoning_tokens = GREATEST(COALESCE(p_reasoning_tokens, 0), 0),
    tool_summary = v_tools,
    settled_at = now()
  WHERE id = v_ledger.id;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'code', 'SETTLED',
    'ledger_id', v_ledger.id,
    'status', 'settled',
    'credits_delta', -v_charge,
    'charged', v_charge,
    'released_reserve', v_release,
    'balance', v_credits.balance,
    'reserved', v_credits.reserved,
    'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_ai_credits(uuid, text, numeric, numeric, int, int, int, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_ai_credits(uuid, text, numeric, numeric, int, int, int, int, jsonb) TO service_role;

-- 4. Atomic idempotent reservation release (error / disconnect recovery)
CREATE OR REPLACE FUNCTION public.release_ai_credit_reservation(
  p_workspace_id uuid,
  p_idempotency_key text,
  p_reason text DEFAULT 'aborted'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_credits public.workspace_ai_credits;
  v_ledger public.ai_credit_ledger;
  v_release numeric(10,2);
BEGIN
  SELECT * INTO v_credits
  FROM public.workspace_ai_credits
  WHERE workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'WORKSPACE_CREDITS_NOT_FOUND');
  END IF;

  SELECT * INTO v_ledger
  FROM public.ai_credit_ledger
  WHERE workspace_id = p_workspace_id
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'RESERVATION_NOT_FOUND');
  END IF;

  IF v_ledger.status <> 'reserved' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'code', 'ALREADY_FINALIZED',
      'ledger_id', v_ledger.id,
      'status', v_ledger.status,
      'balance', v_credits.balance,
      'reserved', v_credits.reserved,
      'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
    );
  END IF;

  v_release := ROUND(LEAST(GREATEST(v_ledger.reserved_amount, 0), v_credits.reserved)::numeric, 2);

  UPDATE public.workspace_ai_credits
  SET
    reserved = GREATEST(reserved - v_release, 0),
    updated_at = now()
  WHERE workspace_id = p_workspace_id
  RETURNING * INTO v_credits;

  UPDATE public.ai_credit_ledger
  SET
    status = 'released',
    credits_delta = 0.00,
    settled_at = now()
  WHERE id = v_ledger.id;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'code', 'RELEASED',
    'reason', COALESCE(p_reason, 'aborted'),
    'ledger_id', v_ledger.id,
    'status', 'released',
    'released_reserve', v_release,
    'balance', v_credits.balance,
    'reserved', v_credits.reserved,
    'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.release_ai_credit_reservation(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_ai_credit_reservation(uuid, text, text) TO service_role;

-- 5. Atomic free-chat daily quota gate with UTC day rollover
CREATE OR REPLACE FUNCTION public.consume_free_chat_turn(
  p_workspace_id uuid,
  p_daily_limit int DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit int;
  v_credits public.workspace_ai_credits;
  v_used int;
  v_reset_at timestamptz;
BEGIN
  v_limit := GREATEST(COALESCE(p_daily_limit, 60), 0);

  PERFORM public.ensure_workspace_ai_credits(p_workspace_id, 100.00);

  SELECT * INTO v_credits
  FROM public.workspace_ai_credits
  WHERE workspace_id = p_workspace_id
  FOR UPDATE;

  IF now() >= v_credits.free_chat_reset_at THEN
    v_used := 0;
    v_reset_at := date_trunc('day', now() + interval '1 day');
  ELSE
    v_used := v_credits.free_chat_count_today;
    v_reset_at := v_credits.free_chat_reset_at;
  END IF;

  IF v_used >= v_limit THEN
    UPDATE public.workspace_ai_credits
    SET
      free_chat_count_today = v_used,
      free_chat_reset_at = v_reset_at,
      updated_at = now()
    WHERE workspace_id = p_workspace_id;

    RETURN jsonb_build_object(
      'allowed', false,
      'used_today', v_used,
      'daily_limit', v_limit,
      'reset_at', v_reset_at
    );
  END IF;

  v_used := v_used + 1;

  UPDATE public.workspace_ai_credits
  SET
    free_chat_count_today = v_used,
    free_chat_reset_at = v_reset_at,
    updated_at = now()
  WHERE workspace_id = p_workspace_id;

  RETURN jsonb_build_object(
    'allowed', true,
    'used_today', v_used,
    'daily_limit', v_limit,
    'reset_at', v_reset_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_free_chat_turn(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_free_chat_turn(uuid, int) TO service_role;

-- 6. Scheduled monthly credit reset for all due workspaces
CREATE OR REPLACE FUNCTION public.reset_due_workspace_ai_credits()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.workspace_ai_credits;
  v_new_balance numeric(12,2);
  v_delta numeric(10,2);
  v_next_reset timestamptz;
  v_count int := 0;
  v_idem_key text;
BEGIN
  FOR v_row IN
    SELECT *
    FROM public.workspace_ai_credits
    WHERE now() >= next_monthly_reset_at
    FOR UPDATE SKIP LOCKED
  LOOP
    v_new_balance := GREATEST(v_row.balance, v_row.monthly_allowance);
    v_delta := ROUND((v_new_balance - v_row.balance)::numeric, 2);
    v_next_reset := CASE
      WHEN v_row.next_monthly_reset_at + interval '1 month' > now()
        THEN v_row.next_monthly_reset_at + interval '1 month'
      ELSE now() + interval '1 month'
    END;
    v_idem_key := 'monthly_reset:' || to_char(v_next_reset AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

    UPDATE public.workspace_ai_credits
    SET
      balance = v_new_balance,
      next_monthly_reset_at = v_next_reset,
      updated_at = now()
    WHERE workspace_id = v_row.workspace_id;

    INSERT INTO public.ai_credit_ledger (
      workspace_id,
      idempotency_key,
      tier,
      status,
      reserved_amount,
      credits_delta,
      settled_at
    )
    VALUES (
      v_row.workspace_id,
      v_idem_key,
      'monthly_reset',
      'settled',
      0.00,
      v_delta,
      now()
    )
    ON CONFLICT (workspace_id, idempotency_key) DO NOTHING;

    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'workspaces_reset', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.reset_due_workspace_ai_credits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_due_workspace_ai_credits() TO service_role;

-- 7. Atomic idempotent credit top-up / plan allowance adjustment helper (service_role only)
CREATE OR REPLACE FUNCTION public.apply_workspace_ai_credit_topup(
  p_workspace_id uuid,
  p_idempotency_key text,
  p_credits numeric,
  p_tier text DEFAULT 'topup',
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_credits public.workspace_ai_credits;
  v_existing public.ai_credit_ledger;
  v_amount numeric(10,2);
  v_ledger_id uuid;
BEGIN
  IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_IDEMPOTENCY_KEY');
  END IF;

  IF p_tier NOT IN ('topup', 'refund', 'adjustment') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TIER');
  END IF;

  v_amount := ROUND(GREATEST(COALESCE(p_credits, 0), 0)::numeric, 2);
  PERFORM public.ensure_workspace_ai_credits(p_workspace_id, 100.00);

  SELECT * INTO v_credits
  FROM public.workspace_ai_credits
  WHERE workspace_id = p_workspace_id
  FOR UPDATE;

  SELECT * INTO v_existing
  FROM public.ai_credit_ledger
  WHERE workspace_id = p_workspace_id
    AND idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'ledger_id', v_existing.id,
      'balance', v_credits.balance,
      'reserved', v_credits.reserved,
      'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
    );
  END IF;

  UPDATE public.workspace_ai_credits
  SET
    balance = balance + v_amount,
    updated_at = now()
  WHERE workspace_id = p_workspace_id
  RETURNING * INTO v_credits;

  INSERT INTO public.ai_credit_ledger (
    workspace_id,
    user_id,
    idempotency_key,
    tier,
    status,
    reserved_amount,
    credits_delta,
    settled_at
  )
  VALUES (
    p_workspace_id,
    p_user_id,
    p_idempotency_key,
    p_tier,
    'settled',
    0.00,
    v_amount,
    now()
  )
  RETURNING id INTO v_ledger_id;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'ledger_id', v_ledger_id,
    'balance', v_credits.balance,
    'reserved', v_credits.reserved,
    'available', GREATEST(v_credits.balance - v_credits.reserved, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_workspace_ai_credit_topup(uuid, text, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_workspace_ai_credit_topup(uuid, text, numeric, text, uuid) TO service_role;
