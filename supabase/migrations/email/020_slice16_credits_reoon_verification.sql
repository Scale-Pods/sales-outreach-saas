-- Migration 020: Slice 16 — Workspace Credit Wallet & Async Reoon Email Verification
-- Strictly RLS-protected via public.get_user_workspace_ids()

-- 1. Workspace Credit Wallets (seed 500 starter credits for existing workspaces)
CREATE TABLE IF NOT EXISTS public.workspace_credit_wallets (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  balance integer NOT NULL DEFAULT 500 CHECK (balance >= 0),
  lifetime_purchased integer NOT NULL DEFAULT 500,
  lifetime_used integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.workspace_credit_wallets (workspace_id, balance, lifetime_purchased, lifetime_used)
SELECT id, 500, 500, 0
FROM public.workspaces
ON CONFLICT (workspace_id) DO NOTHING;

ALTER TABLE public.workspace_credit_wallets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view workspace_credit_wallets" ON public.workspace_credit_wallets;
CREATE POLICY "Workspace members can view workspace_credit_wallets"
  ON public.workspace_credit_wallets
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 2. Immutable Credit Transactions Ledger
CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid,
  type text NOT NULL CHECK (type IN ('grant', 'deduct', 'refund')),
  amount integer NOT NULL CHECK (amount >= 0),
  balance_after integer NOT NULL,
  reason text NOT NULL,
  reference_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_workspace_created
  ON public.credit_transactions (workspace_id, created_at DESC);

ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view credit_transactions" ON public.credit_transactions;
CREATE POLICY "Workspace members can view credit_transactions"
  ON public.credit_transactions
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 3. Async Verification Jobs
CREATE TABLE IF NOT EXISTS public.verification_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  created_by uuid,
  provider text NOT NULL DEFAULT 'reoon',
  external_task_id text,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'processing', 'completed', 'failed', 'resolved')
  ),
  total_emails integer NOT NULL DEFAULT 0,
  processed_emails integer NOT NULL DEFAULT 0,
  credits_deducted integer NOT NULL DEFAULT 0,
  credits_refunded integer NOT NULL DEFAULT 0,
  summary_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  lead_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_verification_jobs_workspace_status
  ON public.verification_jobs (workspace_id, status, created_at DESC);

ALTER TABLE public.verification_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage verification_jobs" ON public.verification_jobs;
CREATE POLICY "Workspace members can manage verification_jobs"
  ON public.verification_jobs
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 4. Expand leads.verification_status & add verification_details
ALTER TABLE public.leads
  DROP CONSTRAINT IF EXISTS leads_verification_status_check;

ALTER TABLE public.leads
  ADD CONSTRAINT leads_verification_status_check CHECK (
    verification_status IN (
      'unverified',
      'pending',
      'safe',
      'valid',
      'invalid',
      'disposable',
      'catch_all',
      'role_account',
      'spamtrap',
      'inbox_full',
      'disabled',
      'unknown'
    )
  );

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS verification_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;
