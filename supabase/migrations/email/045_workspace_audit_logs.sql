-- ============================================================================
-- Migration 045: Customer-Facing Workspace Audit Logs
-- ============================================================================
-- Separate from internal ops.admin_audit_logs. Do NOT apply live until verified.

CREATE TABLE IF NOT EXISTS public.workspace_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id),
  user_name text,
  activity_type text NOT NULL,
  ip_address text,
  campaign_id uuid,
  list_id text,
  webhook_id uuid,
  api_key_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  affected_count int,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_audit_logs_ws_created
  ON public.workspace_audit_logs (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_audit_logs_ws_type_created
  ON public.workspace_audit_logs (workspace_id, activity_type, created_at DESC);

ALTER TABLE public.workspace_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members select workspace_audit_logs" ON public.workspace_audit_logs;
CREATE POLICY "Workspace members select workspace_audit_logs"
  ON public.workspace_audit_logs
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_audit_logs.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );
