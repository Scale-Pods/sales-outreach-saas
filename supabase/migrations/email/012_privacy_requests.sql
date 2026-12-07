-- Migration 012: Self-Serve GDPR / CCPA Privacy & Opt-Out Requests

CREATE TABLE IF NOT EXISTS public.privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  request_type text NOT NULL CHECK (request_type IN ('opt_out', 'data_deletion', 'data_access')),
  status text NOT NULL DEFAULT 'processed',
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_privacy_requests_email_created
  ON public.privacy_requests (email, created_at DESC);

ALTER TABLE public.privacy_requests ENABLE ROW LEVEL SECURITY;

-- Strictly service_role only; no public or authenticated SELECT policy so
-- requesters cannot enumerate other individuals' privacy requests.
