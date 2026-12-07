-- Slice 26B: Email Transport Resilience, OAuth/SMTP Failure Recovery, Hard-Bounce Auto-Pause & Legal Compliance

-- 1. campaign_leads: bounded exponential backoff tracking
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_dispatch_error text;

-- 2. email_accounts: consecutive hard bounce kill-switch + pause_reason + expanded status check
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS consecutive_hard_bounces integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pause_reason text;

ALTER TABLE public.email_accounts
  DROP CONSTRAINT IF EXISTS email_accounts_status_check;

ALTER TABLE public.email_accounts
  ADD CONSTRAINT email_accounts_status_check
  CHECK (
    status = ANY (
      ARRAY[
        'connected'::text,
        'active'::text,
        'paused'::text,
        'needs_reconnect'::text,
        'error'::text,
        'disconnected'::text
      ]
    )
  );

-- 3. campaigns: pause_reason & optional CAN-SPAM physical address footer toggle
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS pause_reason text,
  ADD COLUMN IF NOT EXISTS include_physical_address boolean NOT NULL DEFAULT false;

-- 4. workspaces: CAN-SPAM compliant legal mailing address
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS physical_address text;

-- 5. global_blocklist: allow 'one_click_unsubscribe' reason alongside existing reasons
ALTER TABLE public.global_blocklist
  DROP CONSTRAINT IF EXISTS global_blocklist_reason_check;

ALTER TABLE public.global_blocklist
  ADD CONSTRAINT global_blocklist_reason_check
  CHECK (
    reason = ANY (
      ARRAY[
        'manual'::text,
        'unsubscribed'::text,
        'one_click_unsubscribe'::text,
        'hard_bounce'::text
      ]
    )
    OR reason LIKE 'auto_suppressed_by_gemini_decision_1:%'
  );

NOTIFY pgrst, 'reload schema';
