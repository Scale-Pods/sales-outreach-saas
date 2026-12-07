-- Slice 27: Hardened Razorpay Subscriptions, Webhook Idempotency & Plan Gating

CREATE TABLE IF NOT EXISTS public.workspace_subscriptions (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  plan_slug text NOT NULL DEFAULT 'free'
    CHECK (plan_slug IN ('free', 'basic_monthly', 'pro_monthly', 'enterprise_monthly')),
  subscription_status text NOT NULL DEFAULT 'free'
    CHECK (subscription_status IN (
      'free', 'created', 'authenticated', 'active',
      'pending', 'halted', 'paused', 'cancelled', 'completed'
    )),
  razorpay_customer_id text,
  razorpay_subscription_id text UNIQUE,
  razorpay_plan_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_cycle_end boolean NOT NULL DEFAULT false,
  last_payment_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.razorpay_webhook_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  subscription_id text,
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_subscriptions_rzp_sub
  ON public.workspace_subscriptions (razorpay_subscription_id)
  WHERE razorpay_subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_razorpay_webhook_events_sub
  ON public.razorpay_webhook_events (subscription_id, processed_at DESC);

ALTER TABLE public.workspace_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.razorpay_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members view own subscription" ON public.workspace_subscriptions;
CREATE POLICY "Workspace members view own subscription"
  ON public.workspace_subscriptions
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_subscriptions.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Service role manages workspace_subscriptions" ON public.workspace_subscriptions;
CREATE POLICY "Service role manages workspace_subscriptions"
  ON public.workspace_subscriptions
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages razorpay_webhook_events" ON public.razorpay_webhook_events;
CREATE POLICY "Service role manages razorpay_webhook_events"
  ON public.razorpay_webhook_events
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

GRANT SELECT ON public.workspace_subscriptions TO authenticated;
GRANT ALL ON public.workspace_subscriptions TO service_role, postgres;
GRANT ALL ON public.razorpay_webhook_events TO service_role, postgres;

NOTIFY pgrst, 'reload schema';
