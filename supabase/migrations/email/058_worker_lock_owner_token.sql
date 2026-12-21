-- 058: worker locks remember who holds them (#17).
-- Before: release_worker_lock(key) deleted the lock whoever held it. A run that went past its
-- lock time could release the lock that a newer run had just taken, so two runs overlapped.
-- After: acquire returns a token; release only removes the lock while that token still holds it.
-- The old two functions stay as they are, so code from before this migration keeps working.
-- Safe to run more than once.

ALTER TABLE public.worker_locks
  ADD COLUMN IF NOT EXISTS owner_token uuid;

CREATE OR REPLACE FUNCTION public.try_acquire_worker_lock_owned(
  p_lock_key text,
  p_ttl_seconds integer DEFAULT 120,
  p_owner_token uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_until timestamptz := v_now + make_interval(secs => GREATEST(COALESCE(p_ttl_seconds, 120), 5));
  v_token uuid := COALESCE(p_owner_token, gen_random_uuid());
  v_rows integer := 0;
BEGIN
  INSERT INTO public.worker_locks (lock_key, locked_until, updated_at, owner_token)
  VALUES (p_lock_key, v_until, v_now, v_token)
  ON CONFLICT (lock_key) DO UPDATE
    SET locked_until = EXCLUDED.locked_until,
        updated_at = EXCLUDED.updated_at,
        owner_token = EXCLUDED.owner_token
    WHERE public.worker_locks.locked_until <= v_now;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows > 0 THEN
    RETURN v_token;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_worker_lock_owned(
  p_lock_key text,
  p_owner_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows integer := 0;
BEGIN
  DELETE FROM public.worker_locks
  WHERE lock_key = p_lock_key
    AND owner_token = p_owner_token;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.try_acquire_worker_lock_owned(text, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_worker_lock_owned(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.try_acquire_worker_lock_owned(text, integer, uuid) TO service_role, postgres;
GRANT EXECUTE ON FUNCTION public.release_worker_lock_owned(text, uuid) TO service_role, postgres;

NOTIFY pgrst, 'reload schema';
