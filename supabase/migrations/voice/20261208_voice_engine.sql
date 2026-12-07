-- =====================================================================================
-- Migration 12 · Voice engine in the app (replaces the n8n workflows)
--
-- What this does:
--   1. voice_calls.analysis_lease_until: one server claims a call's AI analysis for 3 minutes,
--      so the same call is never analysed (and paid for) twice.
--   2. Indexes for the engine's recovery pass (unfinished analyses / recordings).
--   3. Automatic runs: Supabase calls the app's /api/voice/engine/tick every 5 seconds
--      (scheduler + live-call monitor + recovery). Needed on Vercel, which has no
--      always-running server.
--   4. A daily clean-up of the run history pg_cron keeps.
--
-- The app address and secret live in ONE row (voice_engine_settings), so moving to your
-- own domain later is a single UPDATE. See "LATER" at the bottom.
--
-- BEFORE RUNNING: fill the two values in step 5 (your app URL and VOICE_ENGINE_SECRET,
-- the same value as in Vercel). Run the whole script once in the Supabase SQL editor.
-- Safe to run again.
-- =====================================================================================


-- 1. Analysis lease ---------------------------------------------------------------------
alter table public.voice_calls add column if not exists analysis_lease_until timestamptz;


-- 2. Indexes for the recovery pass ------------------------------------------------------
create index if not exists voice_calls_pending_analysis_idx
    on public.voice_calls (ended_at) where analysis_status = 'pending';
create index if not exists voice_calls_missing_recording_idx
    on public.voice_calls (ended_at) where recording_path is null;


-- 3. Extensions for timed HTTP calls ----------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;


-- 4. Engine settings (one row; only the service role / SQL editor can read it) ---------
create table if not exists public.voice_engine_settings (
    id             int primary key default 1 check (id = 1),
    app_url        text,                       -- e.g. https://your-project.vercel.app (no trailing slash)
    engine_secret  text,                       -- = VOICE_ENGINE_SECRET in Vercel
    enabled        boolean not null default true,
    updated_at     timestamptz not null default now()
);
alter table public.voice_engine_settings enable row level security;
revoke all on public.voice_engine_settings from anon, authenticated;
grant all on public.voice_engine_settings to service_role;

insert into public.voice_engine_settings (id) values (1) on conflict (id) do nothing;


-- 5. >>> FILL THESE TWO VALUES <<< -------------------------------------------------------
update public.voice_engine_settings
   set app_url       = rtrim('https://FILL-your-project.vercel.app', '/'),
       engine_secret = 'FILL-the-VOICE_ENGINE_SECRET-from-Vercel',
       enabled       = true,
       updated_at    = now()
 where id = 1;


-- 6. The tick: reads the row above and calls the app ------------------------------------
create or replace function public.voice_engine_tick() returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s public.voice_engine_settings%rowtype;
begin
    select * into s from public.voice_engine_settings where id = 1;
    -- nothing configured yet, paused, or placeholder values still in place → do nothing
    if s.id is null or not s.enabled or coalesce(s.app_url, '') !~ '^https://' or s.app_url like '%FILL%'
       or coalesce(s.engine_secret, '') = '' or s.engine_secret like 'FILL%' then
        return;
    end if;
    perform net.http_post(
        url                  := s.app_url || '/api/voice/engine/tick',
        body                 := '{}'::jsonb,
        headers              := jsonb_build_object('Authorization', 'Bearer ' || s.engine_secret, 'Content-Type', 'application/json'),
        timeout_milliseconds := 30000
    );
end;
$$;
revoke all on function public.voice_engine_tick() from public, anon, authenticated;


-- 7. Schedules (re-created each time this script runs) ----------------------------------
do $$
begin
    perform cron.unschedule(jobid) from cron.job where jobname in ('scalepods-voice-engine', 'scalepods-voice-engine-cleanup');
end $$;

-- every 5 seconds: scheduler + live-call monitor (+ recovery once a minute, inside the app)
select cron.schedule('scalepods-voice-engine', '5 seconds', 'select public.voice_engine_tick()');

-- every night at 03:00 UTC: keep one day of pg_cron run history (5-second jobs add ~17k rows a day)
select cron.schedule('scalepods-voice-engine-cleanup', '0 3 * * *',
    $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$);


-- =====================================================================================
-- LATER: moving to your own domain (one statement, the timer picks it up within 5 seconds)
--
--   update public.voice_engine_settings
--      set app_url = 'https://app.yourdomain.com', updated_at = now()
--    where id = 1;
--
-- Also change APP_PUBLIC_URL / NEXT_PUBLIC_APP_URL in Vercel, redeploy, and call
-- POST https://app.yourdomain.com/api/voice/engine/relink once (live agents store the address).
--
-- Pause all automatic calling:   update public.voice_engine_settings set enabled = false where id = 1;
-- Resume:                        update public.voice_engine_settings set enabled = true  where id = 1;
-- Check it is running:           select * from cron.job_run_details where jobid =
--                                    (select jobid from cron.job where jobname = 'scalepods-voice-engine')
--                                order by start_time desc limit 10;
-- See the app's answers:         select status_code, left(content::text, 200), created
--                                  from net._http_response order by created desc limit 10;
-- =====================================================================================
