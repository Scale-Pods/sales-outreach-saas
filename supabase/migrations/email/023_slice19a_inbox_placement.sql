-- Slice 19A: Primary Inbox Placement Engine (MX ESP Matching, Slow Ramp, Sending Jitter & Tracking Controls)

-- 1. Shared MX cache table (no PII)
CREATE TABLE IF NOT EXISTS public.domain_mx_cache (
  domain text PRIMARY KEY,
  esp_provider text NOT NULL CHECK (esp_provider IN ('google', 'microsoft', 'other')),
  checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_domain_mx_cache_checked_at
  ON public.domain_mx_cache (checked_at);

ALTER TABLE public.domain_mx_cache ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'domain_mx_cache' AND policyname = 'Authenticated users can read domain mx cache'
  ) THEN
    CREATE POLICY "Authenticated users can read domain mx cache"
      ON public.domain_mx_cache FOR SELECT
      TO authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'domain_mx_cache' AND policyname = 'Authenticated users can write domain mx cache'
  ) THEN
    CREATE POLICY "Authenticated users can write domain mx cache"
      ON public.domain_mx_cache FOR ALL
      TO authenticated
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

-- 2. Campaigns primary-inbox placement columns (keep existing enable_esp_matching/track_opens/track_clicks/min_delay_seconds intact)
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS text_only_first_touch boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_delay_jitter_seconds integer NOT NULL DEFAULT 180;

-- 3. Email accounts slow-ramp & dispatch jitter columns
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS slow_ramp_start_limit integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS slow_ramp_increment integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS last_dispatched_at timestamptz;
