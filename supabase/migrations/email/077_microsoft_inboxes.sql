-- Migration 077: allow inboxes connected with a Microsoft sign-in (Outlook.com, Hotmail,
-- Live and Microsoft 365).
--
-- email_accounts.provider only accepted google_oauth, google_app_password and
-- custom_imap_smtp (migration 001). The Microsoft connection saves provider = 'microsoft_oauth'.
-- Nothing else changes: the refresh token sits in credentials_encrypted like every other inbox,
-- and esp_type = 'microsoft' was already allowed (migration 006).
--
-- The original check constraint was created without a name, so its name can differ between
-- databases. This drops every CHECK constraint on email_accounts that mentions provider (but not
-- esp_provider / esp_type), then adds one named constraint with the new value.
-- Idempotent: safe to run twice. Touches no voice tables.

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'email_accounts'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ~ '\mprovider\M'
      AND pg_get_constraintdef(con.oid) ~ 'google_oauth'
  LOOP
    EXECUTE format('ALTER TABLE public.email_accounts DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.email_accounts
  ADD CONSTRAINT email_accounts_provider_check
  CHECK (provider IN ('google_oauth', 'google_app_password', 'custom_imap_smtp', 'microsoft_oauth'));
