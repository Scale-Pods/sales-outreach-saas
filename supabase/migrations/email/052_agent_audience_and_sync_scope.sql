-- ============================================================================
-- Migration 052: Agent Audience Controls (Cost Guard), Message Headers & Sync Scope
-- ============================================================================
-- Additive & idempotent. Existing agents automatically receive safe defaults
-- (audience='campaign_leads', reply_only_in_our_threads=true, daily_ai_run_cap=200).

-- 1. Optional sanitized headers_json on messages for future diagnostics
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS headers_json jsonb;

-- 2. Optional sync_scope on email_accounts
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS sync_scope text NOT NULL DEFAULT 'all';

-- 3. Audience & cost-guard controls on workspace_agents
ALTER TABLE public.workspace_agents
  ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'campaign_leads',
  ADD COLUMN IF NOT EXISTS reply_only_in_our_threads boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS excluded_domains text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS skip_crm_statuses text[] NOT NULL DEFAULT ARRAY['not_interested', 'unsubscribed', 'wrong_person']::text[],
  ADD COLUMN IF NOT EXISTS daily_ai_run_cap integer NOT NULL DEFAULT 200;

ALTER TABLE public.workspace_agents
  DROP CONSTRAINT IF EXISTS workspace_agents_audience_check;

ALTER TABLE public.workspace_agents
  ADD CONSTRAINT workspace_agents_audience_check
  CHECK (audience IN ('campaign_leads', 'lead_base'));

ALTER TABLE public.workspace_agents
  DROP CONSTRAINT IF EXISTS workspace_agents_daily_ai_run_cap_check;

ALTER TABLE public.workspace_agents
  ADD CONSTRAINT workspace_agents_daily_ai_run_cap_check
  CHECK (daily_ai_run_cap >= 1);

-- 4. Allow 'skipped_daily_cap' on ai_agent_runs.outcome (NOT VALID + VALIDATE avoids long table-scan lock)
ALTER TABLE public.ai_agent_runs
  DROP CONSTRAINT IF EXISTS ai_agent_runs_outcome_check;

ALTER TABLE public.ai_agent_runs
  ADD CONSTRAINT ai_agent_runs_outcome_check
  CHECK (
    outcome IN (
      'drafted',
      'auto_replied',
      'scheduled',
      'skipped_ooo',
      'skipped_auto_reply',
      'skipped_negative',
      'skipped_cap',
      'skipped_daily_cap',
      'escalated',
      'error'
    )
  ) NOT VALID;

ALTER TABLE public.ai_agent_runs
  VALIDATE CONSTRAINT ai_agent_runs_outcome_check;
