-- Migration 011: Workspace Security Audit Logs (Instantly-style activity trail)

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text,
  action text NOT NULL,
  resource_type text,
  resource_id text,
  affected_count integer NOT NULL DEFAULT 1,
  ip_address text,
  user_agent text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workspace_created
  ON public.audit_logs (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workspace_action
  ON public.audit_logs (workspace_id, action);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view audit logs" ON public.audit_logs;
CREATE POLICY "Workspace members can view audit logs"
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));
