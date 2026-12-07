-- Migration 018: Slice 15B — Workspace AI Agents, Knowledge Base Files & Agent Runs
-- Strictly RLS-protected via public.get_user_workspace_ids()

CREATE TABLE IF NOT EXISTS public.workspace_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  agent_type text NOT NULL CHECK (agent_type IN ('reply_agent', 'deliverability_agent')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  mode text NOT NULL DEFAULT 'review' CHECK (mode IN ('review', 'autopilot')),
  campaign_scope text NOT NULL DEFAULT 'selected' CHECK (campaign_scope IN ('all', 'selected')),
  campaign_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  skip_ooo boolean NOT NULL DEFAULT true,
  skip_auto_replies boolean NOT NULL DEFAULT true,
  skip_not_interested boolean NOT NULL DEFAULT true,
  max_auto_replies_per_lead integer NOT NULL DEFAULT 2,
  reply_delay_minutes integer NOT NULL DEFAULT 2,
  calendar_link text,
  tone_instructions text,
  custom_constraints text,
  escalation_email text,
  escalation_triggers text[] NOT NULL DEFAULT ARRAY['interested', 'meeting_booked', 'human_handoff'],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_agents_workspace_status
  ON public.workspace_agents (workspace_id, agent_type, status);

ALTER TABLE public.workspace_agents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage workspace_agents" ON public.workspace_agents;
CREATE POLICY "Workspace members can manage workspace_agents"
  ON public.workspace_agents
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

CREATE TABLE IF NOT EXISTS public.agent_knowledge_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.workspace_agents(id) ON DELETE CASCADE,
  filename text NOT NULL,
  mime_type text,
  size_bytes integer NOT NULL DEFAULT 0,
  extracted_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_knowledge_files_agent
  ON public.agent_knowledge_files (agent_id, created_at DESC);

ALTER TABLE public.agent_knowledge_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage agent_knowledge_files" ON public.agent_knowledge_files;
CREATE POLICY "Workspace members can manage agent_knowledge_files"
  ON public.agent_knowledge_files
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

CREATE TABLE IF NOT EXISTS public.ai_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.workspace_agents(id) ON DELETE CASCADE,
  campaign_id uuid,
  lead_id uuid,
  thread_key text,
  outcome text NOT NULL CHECK (
    outcome IN (
      'drafted',
      'auto_replied',
      'skipped_ooo',
      'skipped_auto_reply',
      'skipped_negative',
      'skipped_cap',
      'escalated',
      'error'
    )
  ),
  tokens_used integer NOT NULL DEFAULT 0,
  model_used text,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_agent_created
  ON public.ai_agent_runs (agent_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_agent_lead_outcome
  ON public.ai_agent_runs (agent_id, lead_id, outcome);

ALTER TABLE public.ai_agent_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage ai_agent_runs" ON public.ai_agent_runs;
CREATE POLICY "Workspace members can manage ai_agent_runs"
  ON public.ai_agent_runs
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));
