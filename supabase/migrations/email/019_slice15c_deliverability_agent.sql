-- Migration 019: Slice 15C — Deliverability Agent Cycles & Human-in-the-Loop Recommendations
-- Strictly RLS-protected via public.get_user_workspace_ids()

CREATE TABLE IF NOT EXISTS public.deliverability_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.workspace_agents(id) ON DELETE CASCADE,
  health_score integer NOT NULL DEFAULT 100,
  signals_checked integer NOT NULL DEFAULT 0,
  warnings_count integer NOT NULL DEFAULT 0,
  critical_count integer NOT NULL DEFAULT 0,
  summary_markdown text NOT NULL,
  tokens_used integer NOT NULL DEFAULT 0,
  model_used text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deliverability_cycles_agent_created
  ON public.deliverability_cycles (agent_id, created_at DESC);

ALTER TABLE public.deliverability_cycles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage deliverability_cycles" ON public.deliverability_cycles;
CREATE POLICY "Workspace members can manage deliverability_cycles"
  ON public.deliverability_cycles
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

CREATE TABLE IF NOT EXISTS public.deliverability_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL REFERENCES public.deliverability_cycles(id) ON DELETE CASCADE,
  severity text NOT NULL CHECK (severity IN ('healthy', 'warning', 'critical')),
  category text NOT NULL CHECK (
    category IN ('dns', 'blacklist', 'bounce_rate', 'inbox_health', 'esp_balance', 'copy_spam_risk')
  ),
  title text NOT NULL,
  description text NOT NULL,
  action_type text CHECK (action_type IN ('pause_inbox', 'pause_campaign', 'none')),
  target_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'dismissed')),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deliverability_recs_workspace_status
  ON public.deliverability_recommendations (workspace_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deliverability_recs_cycle
  ON public.deliverability_recommendations (cycle_id);

ALTER TABLE public.deliverability_recommendations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage deliverability_recommendations" ON public.deliverability_recommendations;
CREATE POLICY "Workspace members can manage deliverability_recommendations"
  ON public.deliverability_recommendations
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));
