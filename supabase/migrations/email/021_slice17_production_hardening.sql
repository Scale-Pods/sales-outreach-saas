-- Slice 17: Production Reliability, Concurrency Safety & Performance Hardening
-- 1. Atomic lead claiming with dispatch_lock_until & stale-lock recovery (> 5 min)
-- 2. system_heartbeats table for unauthenticated /api/health & worker telemetry
-- 3. Composite indexes on hot query paths

-- 1. Add dispatch_lock_until to campaign_leads
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS dispatch_lock_until timestamptz;

CREATE INDEX IF NOT EXISTS idx_campaign_leads_dispatch_lock
  ON public.campaign_leads (status, dispatch_lock_until)
  WHERE status = 'queued';

-- 2. Upgrade claim_next_campaign_lead with stale lock recovery + 5-min dispatch_lock_until
CREATE OR REPLACE FUNCTION public.claim_next_campaign_lead(p_campaign_id uuid)
RETURNS SETOF public.campaign_leads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_lead_id uuid;
  v_workspace_id uuid;
BEGIN
  -- Multi-tenant security check when called via authenticated user session
  IF auth.uid() IS NOT NULL THEN
    SELECT workspace_id INTO v_workspace_id
    FROM public.campaigns
    WHERE id = p_campaign_id
      AND workspace_id IN (SELECT public.get_user_workspace_ids(auth.uid()));

    IF v_workspace_id IS NULL THEN
      RETURN;
    END IF;
  END IF;

  -- Release stale locks older than 5 minutes if a worker crashed mid-send
  UPDATE public.campaign_leads
  SET status = 'pending',
      dispatch_lock_until = NULL,
      updated_at = now()
  WHERE campaign_id = p_campaign_id
    AND status = 'queued'
    AND (
      (dispatch_lock_until IS NOT NULL AND dispatch_lock_until < now())
      OR (dispatch_lock_until IS NULL AND updated_at < now() - interval '5 minutes')
    );

  -- Lock and claim exactly 1 pending lead ready for dispatch
  SELECT id INTO v_lead_id
  FROM public.campaign_leads
  WHERE campaign_id = p_campaign_id
    AND status = 'pending'
    AND (next_send_at IS NULL OR next_send_at <= now())
  ORDER BY next_send_at ASC NULLS FIRST, created_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_lead_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.campaign_leads
  SET status = 'queued',
      dispatch_lock_until = now() + interval '5 minutes',
      updated_at = now()
  WHERE id = v_lead_id
  RETURNING *;
END;
$function$;

-- Batch atomic claim RPC for worker-runner / high-throughput dispatch
CREATE OR REPLACE FUNCTION public.claim_due_campaign_leads(
  limit_count int DEFAULT 10,
  p_campaign_id uuid DEFAULT NULL
)
RETURNS SETOF public.campaign_leads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_effective_limit int := GREATEST(1, LEAST(COALESCE(limit_count, 10), 100));
BEGIN
  -- Release stale locks older than 5 minutes
  UPDATE public.campaign_leads
  SET status = 'pending',
      dispatch_lock_until = NULL,
      updated_at = now()
  WHERE (p_campaign_id IS NULL OR campaign_id = p_campaign_id)
    AND status = 'queued'
    AND (
      (dispatch_lock_until IS NOT NULL AND dispatch_lock_until < now())
      OR (dispatch_lock_until IS NULL AND updated_at < now() - interval '5 minutes')
    );

  -- Atomically claim up to v_effective_limit due rows using FOR UPDATE SKIP LOCKED
  RETURN QUERY
  WITH due AS (
    SELECT cl.id
    FROM public.campaign_leads cl
    JOIN public.campaigns c ON c.id = cl.campaign_id
    WHERE (p_campaign_id IS NULL OR cl.campaign_id = p_campaign_id)
      AND c.status = 'active'
      AND cl.status = 'pending'
      AND (cl.next_send_at IS NULL OR cl.next_send_at <= now())
      AND (
        auth.uid() IS NULL
        OR cl.workspace_id IN (SELECT public.get_user_workspace_ids(auth.uid()))
      )
    ORDER BY cl.next_send_at ASC NULLS FIRST, cl.created_at ASC
    LIMIT v_effective_limit
    FOR UPDATE OF cl SKIP LOCKED
  )
  UPDATE public.campaign_leads target
  SET status = 'queued',
      dispatch_lock_until = now() + interval '5 minutes',
      updated_at = now()
  FROM due
  WHERE target.id = due.id
  RETURNING target.*;
END;
$function$;

-- 3. System Heartbeats table (mirrors worker_heartbeats for /api/health)
CREATE TABLE IF NOT EXISTS public.system_heartbeats (
  service_name text PRIMARY KEY,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'degraded', 'error')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.system_heartbeats ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_heartbeats' AND policyname = 'Authenticated users can view system heartbeats'
  ) THEN
    CREATE POLICY "Authenticated users can view system heartbeats"
      ON public.system_heartbeats FOR SELECT
      TO authenticated
      USING (true);
  END IF;
END $$;

-- 4. Additional hot-path composite indexes
CREATE INDEX IF NOT EXISTS idx_leads_workspace_verification
  ON public.leads (workspace_id, verification_status);

CREATE INDEX IF NOT EXISTS idx_messages_workspace_direction_received
  ON public.messages (workspace_id, direction, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_token
  ON public.workspace_invites (token)
  WHERE accepted_at IS NULL;
