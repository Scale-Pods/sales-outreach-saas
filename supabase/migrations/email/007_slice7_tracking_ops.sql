-- Migration 007: Slice 7 In-House Custom Tracking Domains, Open/Click Tracking, Quotas & Worker Health
-- Enforces strict multi-tenant Row Level Security via public.get_user_workspace_ids()

-- 1. Create custom_tracking_domains table
CREATE TABLE IF NOT EXISTS public.custom_tracking_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  domain text NOT NULL,
  cname_target text NOT NULL DEFAULT 'track.scalepods.tech',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'failed')),
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id, domain)
);

CREATE INDEX IF NOT EXISTS idx_custom_tracking_domains_workspace ON public.custom_tracking_domains(workspace_id);

-- 2. Extend email_accounts with dkim_selector and custom_tracking_domain_id
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS dkim_selector text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS custom_tracking_domain_id uuid REFERENCES public.custom_tracking_domains(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_email_accounts_tracking_domain ON public.email_accounts(custom_tracking_domain_id);

-- 3. Extend campaigns with track_opens and track_clicks
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS track_opens boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS track_clicks boolean NOT NULL DEFAULT false;

-- 4. Create tracking_links table
CREATE TABLE IF NOT EXISTS public.tracking_links (
  token text PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  campaign_lead_id uuid NOT NULL REFERENCES public.campaign_leads(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('open', 'click')),
  destination_url text DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tracking_links_workspace ON public.tracking_links(workspace_id);
CREATE INDEX IF NOT EXISTS idx_tracking_links_campaign ON public.tracking_links(campaign_id);
CREATE INDEX IF NOT EXISTS idx_tracking_links_lead ON public.tracking_links(campaign_lead_id);

-- 5. Create email_tracking_events table
CREATE TABLE IF NOT EXISTS public.email_tracking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  campaign_lead_id uuid NOT NULL REFERENCES public.campaign_leads(id) ON DELETE CASCADE,
  token text NOT NULL REFERENCES public.tracking_links(token) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('open', 'click')),
  user_agent text DEFAULT NULL,
  ip_hash text DEFAULT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_tracking_events_workspace ON public.email_tracking_events(workspace_id);
CREATE INDEX IF NOT EXISTS idx_email_tracking_events_campaign ON public.email_tracking_events(campaign_id);
CREATE INDEX IF NOT EXISTS idx_email_tracking_events_lead ON public.email_tracking_events(campaign_lead_id);
CREATE INDEX IF NOT EXISTS idx_email_tracking_events_token ON public.email_tracking_events(token);

-- 6. Create workspace_quotas table
CREATE TABLE IF NOT EXISTS public.workspace_quotas (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  plan_tier text NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'starter', 'growth', 'scale')),
  max_email_accounts integer NOT NULL DEFAULT 5,
  max_active_leads integer NOT NULL DEFAULT 1000,
  max_monthly_sends integer NOT NULL DEFAULT 5000,
  monthly_sends_used integer NOT NULL DEFAULT 0,
  cycle_resets_at timestamptz NOT NULL DEFAULT (date_trunc('month', now()) + interval '1 month'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Create worker_heartbeats table
CREATE TABLE IF NOT EXISTS public.worker_heartbeats (
  worker_name text PRIMARY KEY,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  status text CHECK (status IN ('running', 'ok', 'error')),
  items_processed integer DEFAULT 0,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Enable Row Level Security (RLS)
ALTER TABLE public.custom_tracking_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracking_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_tracking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_heartbeats ENABLE ROW LEVEL SECURITY;

-- 9. Non-recursive RLS Policies using public.get_user_workspace_ids()

-- custom_tracking_domains
DROP POLICY IF EXISTS "Users can view workspace custom tracking domains" ON public.custom_tracking_domains;
CREATE POLICY "Users can view workspace custom tracking domains"
  ON public.custom_tracking_domains
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Users can manage workspace custom tracking domains" ON public.custom_tracking_domains;
CREATE POLICY "Users can manage workspace custom tracking domains"
  ON public.custom_tracking_domains
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- tracking_links
DROP POLICY IF EXISTS "Users can view workspace tracking links" ON public.tracking_links;
CREATE POLICY "Users can view workspace tracking links"
  ON public.tracking_links
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Users can manage workspace tracking links" ON public.tracking_links;
CREATE POLICY "Users can manage workspace tracking links"
  ON public.tracking_links
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- email_tracking_events
DROP POLICY IF EXISTS "Users can view workspace tracking events" ON public.email_tracking_events;
CREATE POLICY "Users can view workspace tracking events"
  ON public.email_tracking_events
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

DROP POLICY IF EXISTS "Users can insert workspace tracking events" ON public.email_tracking_events;
CREATE POLICY "Users can insert workspace tracking events"
  ON public.email_tracking_events
  FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- workspace_quotas
DROP POLICY IF EXISTS "Users can view workspace quotas" ON public.workspace_quotas;
CREATE POLICY "Users can view workspace quotas"
  ON public.workspace_quotas
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- workspace_quotas (authenticated users can only view their own quotas; updates restricted to service_role)
DROP POLICY IF EXISTS "Users can manage workspace quotas" ON public.workspace_quotas;
DROP POLICY IF EXISTS "Users can view workspace quotas" ON public.workspace_quotas;
CREATE POLICY "Users can view workspace quotas"
  ON public.workspace_quotas
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- worker_heartbeats (authenticated users can view heartbeats)
DROP POLICY IF EXISTS "Authenticated users can view worker heartbeats" ON public.worker_heartbeats;
CREATE POLICY "Authenticated users can view worker heartbeats"
  ON public.worker_heartbeats
  FOR SELECT
  TO authenticated
  USING (true);

-- 10. Table Permissions
GRANT ALL ON TABLE public.custom_tracking_domains TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.custom_tracking_domains TO authenticated;

GRANT ALL ON TABLE public.tracking_links TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tracking_links TO authenticated;

GRANT ALL ON TABLE public.email_tracking_events TO postgres, service_role;
GRANT SELECT, INSERT ON TABLE public.email_tracking_events TO authenticated;

GRANT ALL ON TABLE public.workspace_quotas TO postgres, service_role;
GRANT SELECT ON TABLE public.workspace_quotas TO authenticated;

GRANT ALL ON TABLE public.worker_heartbeats TO postgres, service_role;
GRANT SELECT ON TABLE public.worker_heartbeats TO authenticated;
