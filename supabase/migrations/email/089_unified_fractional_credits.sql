-- Migration 089: Unified Fractional Credits (numeric(12,2)) & Multi-Channel Ledger Metadata
-- Strictly additive & idempotent. Safe alongside Migration 046.
-- Was numbered 047, the same as the unsubscribe script, and was never run on production.
-- NOT YET RUN on production. The app works without it (it rounds verification credits up).

-- 1. Extend ai_credit_ledger with channel, feature, provider, and COGS estimate metadata
ALTER TABLE IF EXISTS public.ai_credit_ledger
  ADD COLUMN IF NOT EXISTS channel text,
  ADD COLUMN IF NOT EXISTS feature text,
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS provider_cost_usd_est numeric(12,6) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_channel_created
  ON public.ai_credit_ledger (workspace_id, channel, created_at DESC);

-- 2. Upgrade legacy credit/verification tables (if present) from integer to numeric(12,2)
--    so fractional rates (0.25 cr, 0.5 cr) never truncate.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workspace_credit_wallets' AND column_name = 'balance'
  ) THEN
    ALTER TABLE public.workspace_credit_wallets
      ALTER COLUMN balance TYPE numeric(12,2) USING balance::numeric(12,2),
      ALTER COLUMN lifetime_purchased TYPE numeric(12,2) USING lifetime_purchased::numeric(12,2),
      ALTER COLUMN lifetime_used TYPE numeric(12,2) USING lifetime_used::numeric(12,2);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'credit_transactions' AND column_name = 'amount'
  ) THEN
    ALTER TABLE public.credit_transactions
      ALTER COLUMN amount TYPE numeric(12,2) USING amount::numeric(12,2),
      ALTER COLUMN balance_after TYPE numeric(12,2) USING balance_after::numeric(12,2);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'verification_jobs' AND column_name = 'credits_deducted'
  ) THEN
    ALTER TABLE public.verification_jobs
      ALTER COLUMN credits_deducted TYPE numeric(12,2) USING credits_deducted::numeric(12,2),
      ALTER COLUMN credits_refunded TYPE numeric(12,2) USING credits_refunded::numeric(12,2);
  END IF;
END $$;
