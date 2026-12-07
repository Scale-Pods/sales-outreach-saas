-- Migration 006: Slice 6 Deliverability Engine (ESP Matching, Pre-Send MX Lead Verification, and Live SPF/DKIM/DMARC Domain Health)
-- Enforces strict multi-tenant Row Level Security via public.get_user_workspace_ids()

-- 1. Extend email_accounts with esp_type and dns_health
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS esp_type text NOT NULL DEFAULT 'other' CHECK (esp_type IN ('google', 'microsoft', 'other')),
  ADD COLUMN IF NOT EXISTS dns_health jsonb DEFAULT NULL;

-- 2. Extend leads with esp_type, verification_status, and verified_at
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS esp_type text DEFAULT NULL CHECK (esp_type IN ('google', 'microsoft', 'other')),
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'valid', 'invalid', 'disposable')),
  ADD COLUMN IF NOT EXISTS verified_at timestamptz DEFAULT NULL;

-- 3. Extend campaigns with enable_esp_matching and skip_invalid_leads
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS enable_esp_matching boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS skip_invalid_leads boolean NOT NULL DEFAULT true;

-- 4. Shared non-sensitive domain DNS cache (24h TTL lookup store)
CREATE TABLE IF NOT EXISTS public.domain_dns_cache (
  domain text PRIMARY KEY,
  esp_type text NOT NULL CHECK (esp_type IN ('google', 'microsoft', 'other')),
  has_mx boolean NOT NULL,
  mx_records text[] NOT NULL DEFAULT '{}',
  checked_at timestamptz NOT NULL DEFAULT now()
);

-- Index for domain_dns_cache expiry queries
CREATE INDEX IF NOT EXISTS idx_domain_dns_cache_checked_at ON public.domain_dns_cache(checked_at);

-- Enable RLS on domain_dns_cache
ALTER TABLE public.domain_dns_cache ENABLE ROW LEVEL SECURITY;

-- Allow authenticated users and service_role full access to domain_dns_cache
DROP POLICY IF EXISTS "Authenticated users can read domain dns cache" ON public.domain_dns_cache;
CREATE POLICY "Authenticated users can read domain dns cache"
  ON public.domain_dns_cache
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert domain dns cache" ON public.domain_dns_cache;
CREATE POLICY "Authenticated users can insert domain dns cache"
  ON public.domain_dns_cache
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users can update domain dns cache" ON public.domain_dns_cache;
CREATE POLICY "Authenticated users can update domain dns cache"
  ON public.domain_dns_cache
  FOR UPDATE
  TO authenticated
  USING (true);

-- Permissions
GRANT ALL ON TABLE public.domain_dns_cache TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.domain_dns_cache TO authenticated;
