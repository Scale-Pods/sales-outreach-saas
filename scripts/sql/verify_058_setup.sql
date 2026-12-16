-- Local setup for migration 058: roles and the worker_locks table + old functions from 033.
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema if not exists auth;
create or replace function auth.role() returns text language sql as $$ select current_user::text $$;
CREATE TABLE IF NOT EXISTS public.worker_locks (
  lock_key text PRIMARY KEY,
  locked_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.worker_locks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manages worker_locks" ON public.worker_locks;
CREATE POLICY "Service role manages worker_locks"
  ON public.worker_locks
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

GRANT ALL ON public.worker_locks TO service_role, postgres;

CREATE OR REPLACE FUNCTION public.try_acquire_worker_lock(
  p_lock_key text,
  p_ttl_seconds integer DEFAULT 120
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_until timestamptz := v_now + make_interval(secs => GREATEST(COALESCE(p_ttl_seconds, 120), 5));
  v_acquired boolean := false;
BEGIN
  INSERT INTO public.worker_locks (lock_key, locked_until, updated_at)
  VALUES (p_lock_key, v_until, v_now)
  ON CONFLICT (lock_key) DO UPDATE
    SET locked_until = EXCLUDED.locked_until,
        updated_at = EXCLUDED.updated_at
    WHERE public.worker_locks.locked_until <= v_now;

  GET DIAGNOSTICS v_acquired = ROW_COUNT;
  RETURN v_acquired;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_worker_lock(
  p_lock_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.worker_locks WHERE lock_key = p_lock_key;
END;
$$;

GRANT EXECUTE ON FUNCTION public.try_acquire_worker_lock(text, integer) TO service_role, postgres;
GRANT EXECUTE ON FUNCTION public.release_worker_lock(text) TO service_role, postgres;

