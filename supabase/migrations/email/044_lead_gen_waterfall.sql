-- ============================================================================
-- Migration 044: ICP Lead Generation Waterfall (Discovery)
-- ============================================================================
-- Additive-only migration. Do NOT apply live until verified.

CREATE TABLE IF NOT EXISTS public.lead_gen_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id),
  icp_filters jsonb NOT NULL,
  provider_order jsonb NOT NULL,
  target_count int NOT NULL CHECK (target_count > 0 AND target_count <= 200),
  leads_found int NOT NULL DEFAULT 0,
  duplicates_skipped int NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'partial', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_gen_jobs_workspace_created
  ON public.lead_gen_jobs (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.lead_gen_provider_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.lead_gen_jobs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  requested_count int NOT NULL,
  returned_count int NOT NULL DEFAULT 0,
  duplicates_skipped int NOT NULL DEFAULT 0,
  latency_ms int NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('success', 'partial', 'rate_limited', 'circuit_open', 'error', 'skipped')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_gen_provider_runs_job
  ON public.lead_gen_provider_runs (job_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_lead_gen_provider_runs_workspace
  ON public.lead_gen_provider_runs (workspace_id, created_at DESC);

-- Additive nullable provenance columns on public.leads
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS source_provider text;

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS lead_gen_job_id uuid REFERENCES public.lead_gen_jobs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leads_lead_gen_job
  ON public.leads (lead_gen_job_id)
  WHERE lead_gen_job_id IS NOT NULL;

-- Row Level Security scoped strictly to workspace_id
ALTER TABLE public.lead_gen_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_gen_provider_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members manage lead_gen_jobs" ON public.lead_gen_jobs;
CREATE POLICY "Workspace members manage lead_gen_jobs"
  ON public.lead_gen_jobs
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = lead_gen_jobs.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = lead_gen_jobs.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Workspace members manage lead_gen_provider_runs" ON public.lead_gen_provider_runs;
CREATE POLICY "Workspace members manage lead_gen_provider_runs"
  ON public.lead_gen_provider_runs
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = lead_gen_provider_runs.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = lead_gen_provider_runs.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );
