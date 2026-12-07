-- ====================================================================
-- Slice 8 Migration: Persistent Connections, Key Versioning, IMAP Toggle
-- & OAuth Lifecycle Statuses
-- ====================================================================

-- 1. Extend public.email_accounts with vault key versioning, token expiry,
--    IMAP toggle flag, and granular connection_status.
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS key_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS imap_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS connection_status text NOT NULL DEFAULT 'connected'
    CHECK (connection_status IN ('connected', 'needs_reconnect', 'paused', 'error'));

-- 2. Backfill connection_status accurately for existing accounts
UPDATE public.email_accounts
SET connection_status = CASE
  WHEN status = 'error' THEN 'error'
  WHEN is_active = false THEN 'paused'
  ELSE 'connected'
END;

-- 3. Performance indexes for background workers and dashboard lookups
CREATE INDEX IF NOT EXISTS idx_email_accounts_ws_conn_status
  ON public.email_accounts(workspace_id, connection_status);

CREATE INDEX IF NOT EXISTS idx_email_accounts_worker_active
  ON public.email_accounts(is_active, connection_status, status);

-- 4. Ensure RLS policies strictly isolate email_accounts per workspace
ALTER TABLE public.email_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view email accounts" ON public.email_accounts;
CREATE POLICY "Workspace members can view email accounts"
  ON public.email_accounts FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Workspace members can insert email accounts" ON public.email_accounts;
CREATE POLICY "Workspace members can insert email accounts"
  ON public.email_accounts FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Workspace members can update email accounts" ON public.email_accounts;
CREATE POLICY "Workspace members can update email accounts"
  ON public.email_accounts FOR UPDATE
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Workspace members can delete email accounts" ON public.email_accounts;
CREATE POLICY "Workspace members can delete email accounts"
  ON public.email_accounts FOR DELETE
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));
