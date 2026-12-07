-- ============================================================================
-- Phase 2: Full Developer Workbench, Unified Error Capture & Support Tickets
-- ============================================================================

-- 1. Unified Error Events (`ops.error_events`)
CREATE TABLE IF NOT EXISTS ops.error_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid,
  user_id uuid,
  source text NOT NULL CHECK (source IN ('api', 'client', 'worker')),
  route text,
  status_code int,
  error_code text,
  message text NOT NULL,
  correlation_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_error_events_ws_created
  ON ops.error_events (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ops_error_events_created
  ON ops.error_events (created_at DESC);

-- 2. Time-Boxed Entitlement Overrides (`ops.admin_entitlement_overrides`)
CREATE TABLE IF NOT EXISTS ops.admin_entitlement_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  plan_tier text NOT NULL CHECK (plan_tier IN ('free', 'basic_monthly', 'pro_monthly', 'enterprise_monthly')),
  expires_at timestamptz NOT NULL,
  reason text NOT NULL,
  ticket_id text,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_entitlement_overrides_ws_expires
  ON ops.admin_entitlement_overrides (workspace_id, expires_at DESC);

-- Re-assert strict ops schema isolation
GRANT ALL ON ALL TABLES IN SCHEMA ops TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA ops TO service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC, anon, authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON ops.admin_audit_logs FROM PUBLIC, anon, authenticated, service_role;

-- 3. Customer <-> Developer Support Tickets (`public.support_tickets` & `public.support_messages`)
CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  user_email text,
  created_by_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  subject text NOT NULL,
  message text NOT NULL DEFAULT '(Support thread)',
  category text NOT NULL DEFAULT 'general',
  status text NOT NULL DEFAULT 'open',
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  source text NOT NULL DEFAULT 'app',
  page text,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  replies jsonb NOT NULL DEFAULT '[]'::jsonb,
  assigned_admin_email text,
  auto_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  emailed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Safely upgrade pre-existing `public.support_tickets` columns & constraints
ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS assigned_admin_email text,
  ADD COLUMN IF NOT EXISTS auto_context jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.support_tickets
SET created_by_user_id = user_id
WHERE created_by_user_id IS NULL AND user_id IS NOT NULL;

ALTER TABLE public.support_tickets
  DROP CONSTRAINT IF EXISTS support_tickets_status_check;

ALTER TABLE public.support_tickets
  ADD CONSTRAINT support_tickets_status_check
  CHECK (status IN ('open', 'in_progress', 'waiting', 'waiting_customer', 'resolved'));

CREATE INDEX IF NOT EXISTS idx_support_tickets_ws_updated
  ON public.support_tickets (workspace_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_updated
  ON public.support_tickets (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  sender_type text NOT NULL CHECK (sender_type IN ('customer', 'admin', 'ai_agent')),
  sender_id uuid,
  sender_label text NOT NULL,
  body text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_messages_ticket_created
  ON public.support_messages (ticket_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_support_messages_ws_created
  ON public.support_messages (workspace_id, created_at DESC);

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members view own support tickets" ON public.support_tickets;
CREATE POLICY "Workspace members view own support tickets"
  ON public.support_tickets
  FOR SELECT
  TO authenticated
  USING (
    workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid())))
  );

DROP POLICY IF EXISTS "Workspace members create own support tickets" ON public.support_tickets;
CREATE POLICY "Workspace members create own support tickets"
  ON public.support_tickets
  FOR INSERT
  TO authenticated
  WITH CHECK (
    workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid())))
    AND (
      created_by_user_id = (SELECT auth.uid())
      OR (created_by_user_id IS NULL AND user_id = (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Service role manages support_tickets" ON public.support_tickets;
CREATE POLICY "Service role manages support_tickets"
  ON public.support_tickets
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Workspace members view own support messages" ON public.support_messages;
CREATE POLICY "Workspace members view own support messages"
  ON public.support_messages
  FOR SELECT
  TO authenticated
  USING (
    workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid())))
  );

DROP POLICY IF EXISTS "Workspace members post customer messages to own tickets" ON public.support_messages;
CREATE POLICY "Workspace members post customer messages to own tickets"
  ON public.support_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_type = 'customer'
    AND sender_id = (SELECT auth.uid())
    AND workspace_id IN (SELECT public.get_user_workspace_ids((SELECT auth.uid())))
    AND EXISTS (
      SELECT 1 FROM public.support_tickets st
      WHERE st.id = support_messages.ticket_id
        AND st.workspace_id = support_messages.workspace_id
    )
  );

DROP POLICY IF EXISTS "Service role manages support_messages" ON public.support_messages;
CREATE POLICY "Service role manages support_messages"
  ON public.support_messages
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT ON public.support_tickets TO authenticated;
GRANT ALL ON public.support_tickets TO service_role;
GRANT SELECT, INSERT ON public.support_messages TO authenticated;
GRANT ALL ON public.support_messages TO service_role;

-- 4. Private Storage Bucket for Support Ticket Attachments (25 MB, image & video)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments',
  'support-attachments',
  false,
  26214400,
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'];

NOTIFY pgrst, 'reload schema';
