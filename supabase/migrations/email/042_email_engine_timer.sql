-- =====================================================================================
-- NOTE (2026-12-14): SUPERSEDED — DO NOT APPLY IN PRODUCTION.
-- This pg_cron/pg_net migration is NOT the production scheduler. Production scheduling
-- uses our Cloudflare Workers cron (`cloudflare/email-scheduler/`) + daily Vercel
-- safety-net cron (`vercel.json`) calling `POST /api/email/cron/tick`.
-- =====================================================================================
-- EMAIL 042 · Email engine timer (email channel merged into the app, 2026-12-07)
--
-- The email channel's background work (campaign sending, reply sync, deliverability agent,
-- storage pruning) runs in the app at  POST /api/email/cron/tick  (app/api/email/cron/tick).
-- Before the merge a Cloudflare Worker called it every minute; now Supabase pg_cron does.
--
-- Email-only: it has its OWN settings row and its OWN secret (CRON_SECRET), so it never
-- touches the voice engine (voice uses voice_engine_settings + VOICE_ENGINE_SECRET).
-- Needs the pg_cron and pg_net extensions (Supabase → Database → Extensions). Safe to re-run.
--
-- After running it: switch OFF the old Cloudflare cron worker of the standalone email app.
-- =====================================================================================

-- 1. Extensions (no-op when already enabled)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. Settings: where the app lives + the secret the tick route checks (single row, server-only)
create table if not exists public.email_engine_settings (
    id            int primary key default 1 check (id = 1),
    app_url       text,
    cron_secret   text,
    enabled       boolean not null default true,
    updated_at    timestamptz not null default now()
);
alter table public.email_engine_settings enable row level security;
revoke all on public.email_engine_settings from anon, authenticated;
insert into public.email_engine_settings (id, app_url, cron_secret)
values (1, 'https://FILL-your-app.vercel.app', 'FILL-same-value-as-CRON_SECRET')
on conflict (id) do nothing;

-- 3. >>> FILL THESE TWO VALUES, then run the whole script <<<
--    app_url     = APP_PUBLIC_URL (no trailing slash)
--    cron_secret = CRON_SECRET from .env.local / Vercel
update public.email_engine_settings
   set app_url = 'https://FILL-your-app.vercel.app',
       cron_secret = 'FILL-same-value-as-CRON_SECRET',
       updated_at = now()
 where id = 1
   and (app_url like '%FILL%' or cron_secret like 'FILL%');

-- 4. The call pg_cron makes every minute
create or replace function public.email_engine_tick() returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s public.email_engine_settings%rowtype;
begin
    select * into s from public.email_engine_settings where id = 1;
    -- nothing configured yet, paused, or placeholder values still in place → do nothing
    if s.id is null or not s.enabled or coalesce(s.app_url, '') !~ '^https://' or s.app_url like '%FILL%'
       or coalesce(s.cron_secret, '') = '' or s.cron_secret like 'FILL%' then
        return;
    end if;
    perform net.http_post(
        url                  := s.app_url || '/api/email/cron/tick',
        body                 := '{}'::jsonb,
        headers              := jsonb_build_object('Authorization', 'Bearer ' || s.cron_secret, 'Content-Type', 'application/json'),
        timeout_milliseconds := 60000
    );
end;
$$;
revoke all on function public.email_engine_tick() from public, anon, authenticated;

-- 5. Schedule: every minute (same cadence as the old Cloudflare worker)
do $$
begin
    perform cron.unschedule(jobid) from cron.job where jobname = 'scalepods-email-engine';
end $$;
select cron.schedule('scalepods-email-engine', '* * * * *', 'select public.email_engine_tick()');

-- =====================================================================================
-- LATER
--   new domain:  update public.email_engine_settings set app_url = 'https://app.yourdomain.com', updated_at = now() where id = 1;
--   pause:       update public.email_engine_settings set enabled = false where id = 1;
--   check:       select jobname, schedule, active from cron.job order by jobname;
--   last runs:   select status_code, created from net._http_response order by id desc limit 10;
-- =====================================================================================
