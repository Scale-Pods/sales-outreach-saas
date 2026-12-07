-- Slice 27C: Billing UI, Proration Credits, Autopay Metadata & GST Invoices

ALTER TABLE public.workspace_subscriptions
  ADD COLUMN IF NOT EXISTS scheduled_plan_slug text
    CHECK (scheduled_plan_slug IS NULL OR scheduled_plan_slug IN ('free', 'basic_monthly', 'pro_monthly', 'enterprise_monthly')),
  ADD COLUMN IF NOT EXISTS payment_method_type text,
  ADD COLUMN IF NOT EXISTS payment_method_label text,
  ADD COLUMN IF NOT EXISTS autopay_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS razorpay_short_url text;

CREATE TABLE IF NOT EXISTS public.workspace_billing_profiles (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  legal_name text,
  gstin text,
  billing_address text,
  billing_state text,
  billing_country text NOT NULL DEFAULT 'IN',
  billing_email text,
  credit_balance_paise bigint NOT NULL DEFAULT 0 CHECK (credit_balance_paise >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspace_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  razorpay_invoice_id text UNIQUE,
  razorpay_payment_id text,
  invoice_number text NOT NULL UNIQUE,
  plan_slug text NOT NULL,
  subtotal_paise bigint NOT NULL DEFAULT 0,
  gst_paise bigint NOT NULL DEFAULT 0,
  credit_applied_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'open', 'failed')),
  gstin_snapshot text,
  place_of_supply text,
  hosted_url text,
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invoices_ws_issued
  ON public.workspace_invoices (workspace_id, issued_at DESC);

CREATE OR REPLACE FUNCTION public.protect_billing_credit_balance()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND COALESCE(current_user, '') <> 'postgres' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.credit_balance_paise := 0;
    ELSIF TG_OP = 'UPDATE' THEN
      NEW.credit_balance_paise := OLD.credit_balance_paise;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_billing_credit_balance ON public.workspace_billing_profiles;
CREATE TRIGGER trg_protect_billing_credit_balance
  BEFORE INSERT OR UPDATE ON public.workspace_billing_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_billing_credit_balance();

ALTER TABLE public.workspace_billing_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members view billing profile" ON public.workspace_billing_profiles;
CREATE POLICY "Workspace members view billing profile"
  ON public.workspace_billing_profiles
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_billing_profiles.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Workspace owners insert billing profile" ON public.workspace_billing_profiles;
CREATE POLICY "Workspace owners insert billing profile"
  ON public.workspace_billing_profiles
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_billing_profiles.workspace_id
        AND w.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Workspace owners update billing profile" ON public.workspace_billing_profiles;
CREATE POLICY "Workspace owners update billing profile"
  ON public.workspace_billing_profiles
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_billing_profiles.workspace_id
        AND w.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_billing_profiles.workspace_id
        AND w.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Service role manages workspace_billing_profiles" ON public.workspace_billing_profiles;
CREATE POLICY "Service role manages workspace_billing_profiles"
  ON public.workspace_billing_profiles
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Workspace members view own invoices" ON public.workspace_invoices;
CREATE POLICY "Workspace members view own invoices"
  ON public.workspace_invoices
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_invoices.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "Service role manages workspace_invoices" ON public.workspace_invoices;
CREATE POLICY "Service role manages workspace_invoices"
  ON public.workspace_invoices
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

GRANT SELECT, INSERT, UPDATE ON public.workspace_billing_profiles TO authenticated;
GRANT ALL ON public.workspace_billing_profiles TO service_role, postgres;
GRANT SELECT ON public.workspace_invoices TO authenticated;
GRANT ALL ON public.workspace_invoices TO service_role, postgres;

NOTIFY pgrst, 'reload schema';
