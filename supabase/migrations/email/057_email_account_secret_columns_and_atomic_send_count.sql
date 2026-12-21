-- Migration 057: keep inbox logins server-only, and count sends atomically.
--
-- 1. Before: any signed-in member of a workspace could SELECT and UPDATE email_accounts.credentials_encrypted
--    through PostgREST (table-wide grant + workspace RLS). The value is encrypted, but a member could copy it
--    or swap in other credentials. The app reads and writes it only with the service role, so signed-in users
--    lose access to that one column. Every other column keeps today's grants; RLS policies are unchanged.
-- 2. Before: dispatch did read-modify-write on emails_sent_today, so two sends at once could count as one.
--    increment_email_account_sent() does the +1 in one UPDATE and returns the new count.
-- Idempotent: safe to run twice.
-- NOTE for later migrations: a new email_accounts column needs its own
--   GRANT SELECT (col), INSERT (col), UPDATE (col) ON public.email_accounts TO authenticated
-- if the browser-facing routes read or write it with the user session.

DO $$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'email_accounts'
     AND column_name <> 'credentials_encrypted';

  REVOKE SELECT, INSERT, UPDATE ON TABLE public.email_accounts FROM authenticated;
  REVOKE ALL ON TABLE public.email_accounts FROM anon;

  EXECUTE format('GRANT SELECT (%s) ON TABLE public.email_accounts TO authenticated', cols);
  EXECUTE format('GRANT INSERT (%s) ON TABLE public.email_accounts TO authenticated', cols);
  EXECUTE format('GRANT UPDATE (%s) ON TABLE public.email_accounts TO authenticated', cols);
  -- DELETE stays as before (workspace RLS + owner/admin check in the API).
END $$;

CREATE OR REPLACE FUNCTION public.increment_email_account_sent(p_account_id uuid, p_sent_at timestamptz DEFAULT now())
RETURNS integer
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.email_accounts
     SET emails_sent_today = COALESCE(emails_sent_today, 0) + 1,
         consecutive_hard_bounces = 0,
         pause_reason = NULL,
         last_error = NULL,
         last_sent_at = p_sent_at,
         last_dispatched_at = p_sent_at,
         updated_at = p_sent_at
   WHERE id = p_account_id
  RETURNING emails_sent_today;
$$;

REVOKE ALL ON FUNCTION public.increment_email_account_sent(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_email_account_sent(uuid, timestamptz) TO service_role;
