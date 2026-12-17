-- Migration 062: run the email background tick from Supabase every minute (pg_cron + pg_net).
--
-- Why: production only gets the once-a-day Vercel cron (03:00 UTC). The Cloudflare worker's calls are not
-- arriving (ops.worker_heartbeats has only "vercel-cron"), so sending, reply sync, autopilot replies and
-- verification jobs run once a day. pg_cron is already used by this project, so this adds a second,
-- independent scheduler. The tick route's global lock stops two schedulers from running at the same time.
--
-- Inert until the owner stores two Vault secrets themselves (the secret value never goes in a migration):
--   select vault.create_secret('<same value as CRON_SECRET in Vercel>', 'email_cron_secret');
--   select vault.create_secret('https://sales.scalepods.tech', 'email_app_base_url');
-- Without them the job runs, finds nothing, and returns without calling anything.
-- To stop it: select cron.unschedule('scalepods-email-tick');
-- Idempotent: safe to run twice.

CREATE OR REPLACE FUNCTION public.email_tick_ping()
RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_secret text;
  v_base text;
  v_request_id bigint;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'email_cron_secret' LIMIT 1;
  SELECT decrypted_secret INTO v_base FROM vault.decrypted_secrets WHERE name = 'email_app_base_url' LIMIT 1;

  v_secret := btrim(coalesce(v_secret, ''));
  v_base := rtrim(btrim(coalesce(v_base, '')), '/');

  -- Not configured yet, or not a public https address: do nothing.
  IF v_secret = '' OR v_base !~ '^https://[A-Za-z0-9.-]+$' THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
           url := v_base || '/api/email/cron/tick',
           body := '{}'::jsonb,
           headers := jsonb_build_object(
             'Authorization', 'Bearer ' || v_secret,
             'Content-Type', 'application/json',
             'User-Agent', 'ScalePods-Supabase-Email-Scheduler/1.0'
           ),
           timeout_milliseconds := 120000
         )
    INTO v_request_id;
  RETURN v_request_id;
END;
$$;

-- Only the database itself (pg_cron runs as postgres) may call it; never the public or signed-in keys.
REVOKE ALL ON FUNCTION public.email_tick_ping() FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'scalepods-email-tick';
  PERFORM cron.schedule('scalepods-email-tick', '* * * * *', 'select public.email_tick_ping()');
END $$;
