-- Phase 4: Persistent Serverless Rate Limiting (Fixed-Window Atomic Postgres RPC)
-- Safe, idempotent migration; table locked down to service_role via RLS + explicit RPC grants.

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key text PRIMARY KEY,
  hit_count integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expires
  ON public.rate_limit_buckets (expires_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_only_rate_limits" ON public.rate_limit_buckets;
CREATE POLICY "service_role_only_rate_limits"
  ON public.rate_limit_buckets
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_bucket_key text,
  p_max_hits integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, hit_count integer, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_window interval := make_interval(secs => GREATEST(1, p_window_seconds));
  v_hits integer;
  v_expires timestamptz;
BEGIN
  IF random() < 0.05 THEN
    DELETE FROM public.rate_limit_buckets
    WHERE expires_at < v_now - interval '5 minutes';
  END IF;

  INSERT INTO public.rate_limit_buckets (bucket_key, hit_count, window_started_at, expires_at)
  VALUES (p_bucket_key, 1, v_now, v_now + v_window)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    hit_count = CASE
      WHEN public.rate_limit_buckets.expires_at <= v_now THEN 1
      ELSE public.rate_limit_buckets.hit_count + 1
    END,
    window_started_at = CASE
      WHEN public.rate_limit_buckets.expires_at <= v_now THEN v_now
      ELSE public.rate_limit_buckets.window_started_at
    END,
    expires_at = CASE
      WHEN public.rate_limit_buckets.expires_at <= v_now THEN v_now + v_window
      ELSE public.rate_limit_buckets.expires_at
    END
  RETURNING public.rate_limit_buckets.hit_count, public.rate_limit_buckets.expires_at
  INTO v_hits, v_expires;

  RETURN QUERY SELECT
    (v_hits <= GREATEST(1, p_max_hits)) AS allowed,
    v_hits AS hit_count,
    CASE
      WHEN v_hits <= GREATEST(1, p_max_hits) THEN 0
      ELSE GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_expires - v_now)))::integer)
    END AS retry_after_seconds;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
