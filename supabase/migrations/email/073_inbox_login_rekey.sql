-- Migration 073: track the one-time re-encryption of stored inbox logins.
--
-- Some old email_accounts.credentials_encrypted values were encrypted with the built-in fallback key
-- from before ENCRYPTION_KEY was set, and some were stored unencrypted. The cron tick now checks each
-- row once and, where needed, encrypts it again with the configured key
-- (lib/email/credential-rekey.ts). These two columns record that check, so each row is done once and
-- you can see when nothing is left on the old key.
--   credentials_key_status: current | reencrypted | unreadable | empty (null = not checked yet)
--   credentials_key_checked_at: when it was checked
-- When the stored login changes any other way (reconnect, token refresh), a trigger clears both so the
-- row is checked again.
-- Server-only: signed-in users get no grant on the new columns (057 uses column grants).
-- Idempotent: safe to run twice.

ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS credentials_key_status text,
  ADD COLUMN IF NOT EXISTS credentials_key_checked_at timestamptz;

ALTER TABLE public.email_accounts DROP CONSTRAINT IF EXISTS email_accounts_credentials_key_status_check;
ALTER TABLE public.email_accounts
  ADD CONSTRAINT email_accounts_credentials_key_status_check
  CHECK (credentials_key_status IS NULL
         OR credentials_key_status IN ('current', 'reencrypted', 'unreadable', 'empty'));

CREATE OR REPLACE FUNCTION public.email_accounts_reset_credentials_key_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.credentials_encrypted IS DISTINCT FROM OLD.credentials_encrypted
     AND NEW.credentials_key_checked_at IS NOT DISTINCT FROM OLD.credentials_key_checked_at THEN
    NEW.credentials_key_status := NULL;
    NEW.credentials_key_checked_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.email_accounts_reset_credentials_key_check() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS email_accounts_reset_credentials_key_check ON public.email_accounts;
CREATE TRIGGER email_accounts_reset_credentials_key_check
  BEFORE UPDATE ON public.email_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.email_accounts_reset_credentials_key_check();
