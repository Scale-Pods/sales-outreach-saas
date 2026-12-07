-- Migration 015: Slice 12 — ScalePods AI Operations Agent Sessions, Messages & Workspace AI Memory

CREATE TABLE IF NOT EXISTS public.ai_agent_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_sessions_workspace
  ON public.ai_agent_sessions (workspace_id, updated_at DESC);

ALTER TABLE public.ai_agent_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage ai agent sessions" ON public.ai_agent_sessions;
CREATE POLICY "Workspace members can manage ai agent sessions"
  ON public.ai_agent_sessions
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

CREATE TABLE IF NOT EXISTS public.ai_agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ai_agent_sessions(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  follow_up_suggestions jsonb NOT NULL DEFAULT '[]'::jsonb,
  pending_action jsonb,
  action_status text CHECK (action_status IN ('pending', 'approved', 'cancelled', 'executed', 'failed')),
  feedback text CHECK (feedback IN ('up', 'down')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_messages_session
  ON public.ai_agent_messages (session_id, created_at ASC);

ALTER TABLE public.ai_agent_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage ai agent messages" ON public.ai_agent_messages;
CREATE POLICY "Workspace members can manage ai agent messages"
  ON public.ai_agent_messages
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

CREATE TABLE IF NOT EXISTS public.workspace_ai_memory (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  business_description text,
  offerings jsonb NOT NULL DEFAULT '[]'::jsonb,
  icps jsonb NOT NULL DEFAULT '[]'::jsonb,
  case_studies jsonb NOT NULL DEFAULT '[]'::jsonb,
  guidance_rules text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.workspace_ai_memory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage workspace ai memory" ON public.workspace_ai_memory;
CREATE POLICY "Workspace members can manage workspace ai memory"
  ON public.workspace_ai_memory
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));
