-- Migration 048: Multi-Recipient Notification Routing, Verification, Deliveries Outbox & System Mailer Telemetry

-- 1. Notification Recipients (Workspace & Per-Campaign scopes)
CREATE TABLE IF NOT EXISTS public.notification_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('workspace', 'campaign')),
  campaign_id uuid NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email) AND length(trim(email)) > 0),
  display_name text NULL,
  categories text[] NOT NULL DEFAULT ARRAY['positive', 'disconnect']::text[],
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'disabled', 'bouncing')),
  verification_token_hash text NULL,
  verification_sent_at timestamptz NULL,
  verified_at timestamptz NULL,
  unsubscribed_at timestamptz NULL,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  last_error text NULL,
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (scope = 'workspace' AND campaign_id IS NULL) OR
    (scope = 'campaign' AND campaign_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_recipients_scope_email
  ON public.notification_recipients (
    workspace_id,
    scope,
    COALESCE(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(email)
  );

CREATE INDEX IF NOT EXISTS idx_notification_recipients_lookup
  ON public.notification_recipients (workspace_id, scope, campaign_id, status);

ALTER TABLE public.notification_recipients
  ALTER COLUMN categories SET DEFAULT ARRAY['positive', 'disconnect']::text[];

ALTER TABLE public.notification_recipients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view notification recipients" ON public.notification_recipients;
CREATE POLICY "Workspace members can view notification recipients"
  ON public.notification_recipients
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- Security: Never allow authenticated clients to INSERT/UPDATE/DELETE directly or SELECT verification_token_hash.
-- All writes go through Next.js API routes using service_role after role checks & verification.
DROP POLICY IF EXISTS "Workspace admins can manage notification recipients" ON public.notification_recipients;
REVOKE ALL ON public.notification_recipients FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  workspace_id,
  scope,
  campaign_id,
  email,
  display_name,
  categories,
  status,
  verification_sent_at,
  verified_at,
  unsubscribed_at,
  consecutive_failures,
  last_error,
  created_by,
  created_at
) ON public.notification_recipients TO authenticated;

-- 2. Explicit Per-Workspace Migration Marker + Per-Campaign Notification Routing
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS migrated_to_recipients_at timestamptz NULL;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS notification_routing text NOT NULL DEFAULT 'inherit'
  CHECK (notification_routing IN ('inherit', 'add', 'override'));

-- 3. Notification Delivery Outbox & Retry Ledger
CREATE TABLE IF NOT EXISTS public.notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  campaign_id uuid NULL REFERENCES public.campaigns(id) ON DELETE SET NULL,
  thread_id text NULL,
  message_id text NULL,
  recipient_id uuid NULL REFERENCES public.notification_recipients(id) ON DELETE SET NULL,
  recipient_email text NOT NULL,
  category text NOT NULL,
  purpose text NOT NULL DEFAULT 'alert',
  provider text NULL,
  provider_message_id text NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped', 'throttled', 'ambiguous')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NULL,
  last_error text NULL,
  payload_json jsonb NULL,
  dedupe_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_ws_created
  ON public.notification_deliveries (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_recipient_throttle
  ON public.notification_deliveries (lower(recipient_email), created_at DESC)
  WHERE status = 'sent';

ALTER TABLE public.notification_deliveries
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  c_name text;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.notification_deliveries'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%status%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.notification_deliveries DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_status_check
    CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped', 'throttled', 'ambiguous'));
END $$;

DROP INDEX IF EXISTS public.idx_notification_deliveries_retry_queue;
CREATE INDEX idx_notification_deliveries_retry_queue
  ON public.notification_deliveries (status, next_attempt_at, updated_at)
  WHERE status IN ('queued', 'sending', 'failed');

ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view notification deliveries" ON public.notification_deliveries;
CREATE POLICY "Workspace members can view notification deliveries"
  ON public.notification_deliveries
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- Security: Writes and full payload_json (which includes stop-alerts token links) are service_role-only.
REVOKE ALL ON public.notification_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  workspace_id,
  campaign_id,
  thread_id,
  message_id,
  recipient_id,
  recipient_email,
  category,
  purpose,
  provider,
  provider_message_id,
  status,
  attempts,
  next_attempt_at,
  last_error,
  dedupe_key,
  created_at,
  updated_at,
  sent_at
) ON public.notification_deliveries TO authenticated;

-- 4. System Mailer Telemetry Events (server-only via service_role; zero client read/write access)
CREATE TABLE IF NOT EXISTS public.system_mailer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (event_type IN ('failover', 'total_failure', 'ambiguous')),
  provider text NULL,
  purpose text NULL,
  error_message text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_mailer_events_created
  ON public.system_mailer_events (created_at DESC);

ALTER TABLE public.system_mailer_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.system_mailer_events FROM PUBLIC, anon, authenticated;

-- 5. Backfill existing verified single-email settings into notification_recipients & stamp migration marker
INSERT INTO public.notification_recipients (
  workspace_id,
  scope,
  campaign_id,
  email,
  display_name,
  categories,
  status,
  verified_at,
  created_at
)
SELECT
  wns.workspace_id,
  'workspace' AS scope,
  NULL AS campaign_id,
  lower(trim(wns.notify_email)) AS email,
  NULL AS display_name,
  -- Preserve each workspace's exact existing flags from workspace_notification_settings (new default applies only to newly created recipients).
  ARRAY_REMOVE(
    ARRAY[
      CASE WHEN wns.notify_on_positive THEN 'positive' ELSE NULL END,
      CASE WHEN wns.notify_on_negative THEN 'negative' ELSE NULL END,
      CASE WHEN wns.notify_on_ooo THEN 'ooo' ELSE NULL END,
      CASE WHEN wns.notify_on_all_replies THEN 'all' ELSE NULL END,
      CASE WHEN wns.notify_on_disconnect THEN 'disconnect' ELSE NULL END
    ],
    NULL
  ) AS categories,
  'verified' AS status,
  now() AS verified_at,
  COALESCE(wns.updated_at, now()) AS created_at
FROM public.workspace_notification_settings wns
WHERE COALESCE(trim(wns.notify_email), '') ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
ON CONFLICT (
  workspace_id,
  scope,
  COALESCE(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid),
  lower(email)
) DO NOTHING;

UPDATE public.workspaces w
SET migrated_to_recipients_at = COALESCE(w.migrated_to_recipients_at, now())
FROM public.workspace_notification_settings wns
WHERE wns.workspace_id = w.id
  AND COALESCE(trim(wns.notify_email), '') ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  AND w.migrated_to_recipients_at IS NULL;
