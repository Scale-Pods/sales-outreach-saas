-- ============================================================================
-- Phase 0 (Instrumentation) & Phase 1 (Read-Only /admin Ops Plane)
-- Dedicated isolated `ops` schema, immutable audit logs, telemetry tables,
-- config_history triggers (with credential redaction), and daily rollup metrics.
-- ============================================================================

-- 1. Isolated `ops` Schema & Strict Role Privileges
CREATE SCHEMA IF NOT EXISTS ops;

REVOKE ALL ON SCHEMA ops FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA ops TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops GRANT ALL ON ROUTINES TO service_role;

-- 2. Admin Identity & Append-Only Immutable Audit Logs
CREATE TABLE IF NOT EXISTS ops.platform_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('super_admin', 'support_write', 'support_read', 'billing_ops')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ops.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL,
  admin_email text NOT NULL,
  target_workspace_id uuid,
  action text NOT NULL,
  ticket_id text,
  reason text,
  before_state jsonb,
  after_state jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_admin_audit_created
  ON ops.admin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ops_admin_audit_ws_created
  ON ops.admin_audit_logs (target_workspace_id, created_at DESC)
  WHERE target_workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ops_admin_audit_action
  ON ops.admin_audit_logs (action, created_at DESC);

-- Enforce true append-only immutability (service_role bypasses RLS, so REVOKE + TRIGGER)
REVOKE ALL ON ops.admin_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON ops.admin_audit_logs TO service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON ops.admin_audit_logs FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION ops.block_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ops.admin_audit_logs is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_ops_admin_audit_immutable_row ON ops.admin_audit_logs;
CREATE TRIGGER trg_ops_admin_audit_immutable_row
  BEFORE UPDATE OR DELETE ON ops.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION ops.block_audit_mutation();

DROP TRIGGER IF EXISTS trg_ops_admin_audit_immutable_truncate ON ops.admin_audit_logs;
CREATE TRIGGER trg_ops_admin_audit_immutable_truncate
  BEFORE TRUNCATE ON ops.admin_audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION ops.block_audit_mutation();

-- 3. Phase 0 Instrumentation Tables
CREATE TABLE IF NOT EXISTS ops.send_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  campaign_id uuid,
  inbox_id uuid,
  message_id text,
  status text NOT NULL,
  provider_code text,
  error_message text,
  latency_ms integer,
  scheduled_at timestamptz,
  sent_at timestamptz,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_send_attempts_ws_created
  ON ops.send_attempts (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ops_send_attempts_status_created
  ON ops.send_attempts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS ops.job_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid,
  queue text NOT NULL,
  job_id text,
  state text NOT NULL,
  worker_id text,
  error_message text,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_job_events_ws_created
  ON ops.job_events (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ops_job_events_queue_created
  ON ops.job_events (queue, created_at DESC);

CREATE TABLE IF NOT EXISTS ops.connection_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'voice')),
  provider text,
  account_id uuid,
  event_type text NOT NULL,
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_connection_events_ws_created
  ON ops.connection_events (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ops.billing_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  razorpay_event_id text UNIQUE NOT NULL,
  event_type text NOT NULL,
  workspace_id uuid,
  raw_payload jsonb NOT NULL,
  signature_valid boolean NOT NULL,
  processed_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_billing_webhook_events_ws_created
  ON ops.billing_webhook_events (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ops.config_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid,
  table_name text NOT NULL,
  record_id uuid,
  actor_user_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_config_history_ws_created
  ON ops.config_history (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ops.worker_heartbeats (
  worker_name text PRIMARY KEY,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  version text,
  metadata jsonb
);

CREATE TABLE IF NOT EXISTS ops.platform_daily_metrics (
  metric_date date PRIMARY KEY,
  total_users int NOT NULL DEFAULT 0,
  total_workspaces int NOT NULL DEFAULT 0,
  active_subs_inr int NOT NULL DEFAULT 0,
  active_subs_usd int NOT NULL DEFAULT 0,
  mrr_inr_paise bigint NOT NULL DEFAULT 0,
  mrr_usd_cents bigint NOT NULL DEFAULT 0,
  connected_inboxes int NOT NULL DEFAULT 0,
  emails_sent_24h int NOT NULL DEFAULT 0,
  bounce_rate_24h numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Non-secret OAuth scopes column on email_accounts so admin inspector never decrypts secrets
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS oauth_scopes text[];

-- Ensure privileges for all tables/sequences in `ops` (and re-assert audit log append-only revokes)
GRANT ALL ON ALL TABLES IN SCHEMA ops TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA ops TO service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC, anon, authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON ops.admin_audit_logs FROM PUBLIC, anon, authenticated, service_role;

-- 4. Config History Audit Trigger (Redacts encrypted credential columns strictly)
CREATE OR REPLACE FUNCTION ops.record_config_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ops, public
AS $$
DECLARE
  v_secret_keys CONSTANT text[] := ARRAY[
    'credentials_encrypted',
    'smtp_password_enc',
    'imap_password_enc',
    'oauth_access_token_enc',
    'oauth_refresh_token_enc',
    'smtp_password',
    'imap_password',
    'oauth_access_token',
    'oauth_refresh_token',
    'access_token',
    'refresh_token',
    'app_password'
  ];
  v_volatile_keys CONSTANT text[] := ARRAY[
    'updated_at',
    'emails_sent_today',
    'last_sent_at',
    'last_dispatched_at',
    'last_synced_at',
    'gmail_history_id'
  ];
  v_old jsonb := NULL;
  v_new jsonb := NULL;
  v_old_cmp jsonb;
  v_new_cmp jsonb;
  v_workspace_id uuid := NULL;
  v_record_id uuid := NULL;
  v_actor_id uuid := NULL;
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD) - v_secret_keys;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_new := to_jsonb(NEW) - v_secret_keys;
    -- Skip high-frequency runtime telemetry counter bumps (emails_sent_today, last_synced_at, etc.)
    v_old_cmp := v_old - v_volatile_keys;
    v_new_cmp := v_new - v_volatile_keys;
    IF v_old_cmp IS NOT DISTINCT FROM v_new_cmp THEN
      RETURN NULL;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'workspaces' THEN
    v_workspace_id := COALESCE(NEW.id, OLD.id);
    v_record_id := COALESCE(NEW.id, OLD.id);
  ELSE
    v_workspace_id := NULLIF(COALESCE(v_new->>'workspace_id', v_old->>'workspace_id'), '')::uuid;
    v_record_id := NULLIF(COALESCE(v_new->>'id', v_old->>'id'), '')::uuid;
  END IF;

  BEGIN
    v_actor_id := auth.uid();
  EXCEPTION WHEN OTHERS THEN
    v_actor_id := NULL;
  END;

  INSERT INTO ops.config_history (
    workspace_id,
    table_name,
    record_id,
    actor_user_id,
    old_data,
    new_data
  ) VALUES (
    v_workspace_id,
    TG_TABLE_NAME,
    v_record_id,
    v_actor_id,
    v_old,
    v_new
  );

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION ops.record_config_history() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_config_history_campaigns ON public.campaigns;
CREATE TRIGGER trg_ops_config_history_campaigns
  AFTER UPDATE OR DELETE ON public.campaigns
  FOR EACH ROW
  EXECUTE FUNCTION ops.record_config_history();

DROP TRIGGER IF EXISTS trg_ops_config_history_campaign_steps ON public.campaign_steps;
CREATE TRIGGER trg_ops_config_history_campaign_steps
  AFTER UPDATE OR DELETE ON public.campaign_steps
  FOR EACH ROW
  EXECUTE FUNCTION ops.record_config_history();

DROP TRIGGER IF EXISTS trg_ops_config_history_workspaces ON public.workspaces;
CREATE TRIGGER trg_ops_config_history_workspaces
  AFTER UPDATE OR DELETE ON public.workspaces
  FOR EACH ROW
  EXECUTE FUNCTION ops.record_config_history();

DROP TRIGGER IF EXISTS trg_ops_config_history_email_accounts ON public.email_accounts;
CREATE TRIGGER trg_ops_config_history_email_accounts
  AFTER UPDATE OR DELETE ON public.email_accounts
  FOR EACH ROW
  EXECUTE FUNCTION ops.record_config_history();

-- 5. Daily Platform Rollup Function (`ops.refresh_platform_daily_metrics`)
CREATE OR REPLACE FUNCTION ops.refresh_platform_daily_metrics()
RETURNS ops.platform_daily_metrics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ops, public, auth
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_total_users int := 0;
  v_total_workspaces int := 0;
  v_active_subs_inr int := 0;
  v_active_subs_usd int := 0;
  v_mrr_inr_paise bigint := 0;
  v_mrr_usd_cents bigint := 0;
  v_connected_inboxes int := 0;
  v_emails_sent_24h int := 0;
  v_bounces_24h int := 0;
  v_bounce_rate_24h numeric := 0;
  v_result ops.platform_daily_metrics;
BEGIN
  SELECT COUNT(*)::int INTO v_total_users FROM auth.users;
  SELECT COUNT(*)::int INTO v_total_workspaces FROM public.workspaces;

  WITH active_paid AS (
    SELECT
      ws.workspace_id,
      ws.plan_slug,
      COALESCE(
        (
          SELECT UPPER(wi.currency)
          FROM public.workspace_invoices wi
          WHERE wi.workspace_id = ws.workspace_id AND wi.status = 'paid'
          ORDER BY wi.issued_at DESC
          LIMIT 1
        ),
        CASE
          WHEN COALESCE(UPPER(bp.billing_country), 'IN') = 'IN' THEN 'INR'
          ELSE 'USD'
        END
      ) AS effective_currency,
      CASE ws.plan_slug
        WHEN 'basic_monthly' THEN 100
        WHEN 'pro_monthly' THEN 200
        WHEN 'enterprise_monthly' THEN 300
        ELSE 0
      END::bigint AS unit_amount
    FROM public.workspace_subscriptions ws
    LEFT JOIN public.workspace_billing_profiles bp ON bp.workspace_id = ws.workspace_id
    WHERE ws.subscription_status IN ('active', 'authenticated', 'pending')
      AND ws.plan_slug IN ('basic_monthly', 'pro_monthly', 'enterprise_monthly')
  )
  SELECT
    COUNT(*) FILTER (WHERE effective_currency <> 'USD')::int,
    COUNT(*) FILTER (WHERE effective_currency = 'USD')::int,
    COALESCE(SUM(unit_amount) FILTER (WHERE effective_currency <> 'USD'), 0)::bigint,
    COALESCE(SUM(unit_amount) FILTER (WHERE effective_currency = 'USD'), 0)::bigint
  INTO
    v_active_subs_inr,
    v_active_subs_usd,
    v_mrr_inr_paise,
    v_mrr_usd_cents
  FROM active_paid;

  SELECT COUNT(*)::int
  INTO v_connected_inboxes
  FROM public.email_accounts
  WHERE connection_status = 'connected'
    AND is_active = true;

  SELECT
    COUNT(*) FILTER (WHERE status = 'sent')::int,
    COUNT(*) FILTER (WHERE status IN ('bounced', 'hard_bounce_5xx'))::int
  INTO v_emails_sent_24h, v_bounces_24h
  FROM ops.send_attempts
  WHERE created_at >= now() - interval '24 hours';

  IF v_emails_sent_24h = 0 THEN
    SELECT COUNT(*)::int
    INTO v_emails_sent_24h
    FROM public.messages
    WHERE direction = 'outbound'
      AND received_at >= now() - interval '24 hours';
  END IF;

  IF (v_emails_sent_24h + v_bounces_24h) > 0 THEN
    v_bounce_rate_24h := ROUND((v_bounces_24h::numeric / (v_emails_sent_24h + v_bounces_24h)::numeric) * 100, 2);
  ELSE
    v_bounce_rate_24h := 0;
  END IF;

  INSERT INTO ops.platform_daily_metrics (
    metric_date,
    total_users,
    total_workspaces,
    active_subs_inr,
    active_subs_usd,
    mrr_inr_paise,
    mrr_usd_cents,
    connected_inboxes,
    emails_sent_24h,
    bounce_rate_24h,
    updated_at
  ) VALUES (
    v_today,
    v_total_users,
    v_total_workspaces,
    v_active_subs_inr,
    v_active_subs_usd,
    v_mrr_inr_paise,
    v_mrr_usd_cents,
    v_connected_inboxes,
    v_emails_sent_24h,
    v_bounce_rate_24h,
    now()
  )
  ON CONFLICT (metric_date) DO UPDATE
  SET
    total_users = EXCLUDED.total_users,
    total_workspaces = EXCLUDED.total_workspaces,
    active_subs_inr = EXCLUDED.active_subs_inr,
    active_subs_usd = EXCLUDED.active_subs_usd,
    mrr_inr_paise = EXCLUDED.mrr_inr_paise,
    mrr_usd_cents = EXCLUDED.mrr_usd_cents,
    connected_inboxes = EXCLUDED.connected_inboxes,
    emails_sent_24h = EXCLUDED.emails_sent_24h,
    bounce_rate_24h = EXCLUDED.bounce_rate_24h,
    updated_at = now()
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION ops.refresh_platform_daily_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops.refresh_platform_daily_metrics() TO service_role;

-- Expose `ops` to PostgREST `service_role` only (anon/authenticated remain blocked by REVOKE ALL ON SCHEMA ops)
DO $$
BEGIN
  EXECUTE 'ALTER ROLE authenticator SET pgrst.db_schemas = ''public, graphql_public, ops''';
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- Reload PostgREST schema & config cache cleanly
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
