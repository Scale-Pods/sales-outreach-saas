-- =====================================================================================
-- ScalePods SaaS — voice upgrade (run AFTER 20261123_voice_call_analyses.sql). Safe to re-run.
--
--  1. call_reply_track   a real conversation (answered + longer than reply_track_seconds,
--                        default 18 s, not voicemail / AI screener) marks the LEAD as
--                        reply-tracked: its remaining calls are cancelled and it is never
--                        scheduled again, in any campaign.
--  2. Campaign call schedule chosen in the app: preferred days, calling window, timezone,
--     and per call the gap (days after the previous call) and the time of day.
--  3. 4 concurrent calls by default (Basic plan allows 4).
--  4. App views: voice_campaign_lead_status, voice_campaign_stats.
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. Concurrency: 4 calls at once, LOCKED by default
--    The value lives in workspace_voice_settings.max_concurrent (not hard-coded anywhere).
--    Users cannot change it from the app while concurrency_unlocked = false.
--    To allow a workspace to raise it (e.g. it moved to a paid Vapi plan with more
--    concurrent lines), an admin runs:
--      update public.workspace_voice_settings set concurrency_unlocked = true
--       where workspace_id = '<workspace uuid>';
--    (the plan_limits.max_concurrent_calls of the workspace's plan is still the ceiling)
-- -------------------------------------------------------------------------------------
update public.plan_limits set max_concurrent_calls = greatest(max_concurrent_calls, 4) where plan_id = 'basic';
alter table public.workspace_voice_settings alter column max_concurrent set default 4;
alter table public.workspace_voice_settings add column if not exists concurrency_unlocked boolean not null default false;
update public.workspace_voice_settings set max_concurrent = 4 where not concurrency_unlocked;   -- everyone locked starts at 4

-- -------------------------------------------------------------------------------------
-- 2. call_reply_track
-- -------------------------------------------------------------------------------------
alter table public.workspace_voice_settings add column if not exists reply_track_seconds int not null default 18;
alter table public.workspace_voice_settings add column if not exists stop_on_reply_track boolean not null default true;
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'workspace_voice_settings_reply_track_seconds_check') then
        alter table public.workspace_voice_settings add constraint workspace_voice_settings_reply_track_seconds_check
            check (reply_track_seconds between 5 and 600);
    end if;
end;
$$;

alter table public.leads add column if not exists call_reply_track            boolean not null default false;
alter table public.leads add column if not exists call_reply_tracked_at       timestamptz;
alter table public.leads add column if not exists call_reply_call_id          text;
alter table public.leads add column if not exists call_reply_duration_seconds numeric(10, 2);
create index if not exists idx_leads_call_reply_track on public.leads (workspace_id) where call_reply_track;

alter table public.campaign_leads add column if not exists call_reply_track      boolean not null default false;
alter table public.campaign_leads add column if not exists call_reply_tracked_at timestamptz;
alter table public.campaign_leads add column if not exists call_reply_call_id    text;

alter table public.voice_calls add column if not exists call_reply_track boolean not null default false;

-- Runs on every insert/update of voice_calls (the fetcher, the webhook and the AI analysis all
-- write there). A "real call" = outcome completed, duration > reply_track_seconds, and not
-- flagged voicemail / AI screener / no answer. If the AI later says it was a voicemail, the
-- mark is undone and the cancelled calls are put back in the queue.
create or replace function public.voice_reply_track_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    vs      public.workspace_voice_settings%rowtype;
    v_real  boolean;
begin
    if new.lead_id is null then return new; end if;
    -- an upsert that will hit ON CONFLICT is judged by the UPDATE pass on the merged row
    if tg_op = 'INSERT' and exists (select 1 from public.voice_calls where call_id = new.call_id) then
        return new;
    end if;
    select * into vs from public.workspace_voice_settings where workspace_id = new.workspace_id;

    v_real := coalesce(new.outcome_status, '') = 'completed'
          and coalesce(new.duration_seconds, 0) > coalesce(vs.reply_track_seconds, 18)
          and not coalesce(new.is_voicemail, false)
          and not coalesce(new.is_ai_screener, false)
          and coalesce(new.sentiment, '') not in ('voicemail', 'ai_screener', 'no_answer');

    if v_real and not new.call_reply_track then
        new.call_reply_track := true;
        update public.leads
           set call_reply_track = true,
               call_reply_tracked_at = coalesce(call_reply_tracked_at, now()),
               call_reply_call_id = coalesce(call_reply_call_id, new.call_id),
               call_reply_duration_seconds = coalesce(call_reply_duration_seconds, new.duration_seconds)
         where id = new.lead_id;
        if new.campaign_lead_id is not null then
            update public.campaign_leads
               set call_reply_track = true,
                   call_reply_tracked_at = coalesce(call_reply_tracked_at, now()),
                   call_reply_call_id = coalesce(call_reply_call_id, new.call_id)
             where id = new.campaign_lead_id;
        end if;
        if coalesce(vs.stop_on_reply_track, true) then
            update public.voice_call_attempts
               set status = 'cancelled', note = 'cancelled: reply_tracked'
             where lead_id = new.lead_id and status = 'scheduled';
        end if;
    elsif not v_real and new.call_reply_track then
        new.call_reply_track := false;
        update public.leads
           set call_reply_track = false, call_reply_tracked_at = null, call_reply_call_id = null, call_reply_duration_seconds = null
         where id = new.lead_id and call_reply_call_id = new.call_id;
        update public.campaign_leads
           set call_reply_track = false, call_reply_tracked_at = null, call_reply_call_id = null
         where call_reply_call_id = new.call_id;
        if not exists (select 1 from public.leads where id = new.lead_id and call_reply_track) then
            update public.voice_call_attempts
               set status = 'scheduled', note = null
             where lead_id = new.lead_id and status = 'cancelled' and note = 'cancelled: reply_tracked';
        end if;
    end if;
    return new;
end;
$$;
drop trigger if exists trg_voice_calls_reply_track on public.voice_calls;
create trigger trg_voice_calls_reply_track before insert or update on public.voice_calls
    for each row execute function public.voice_reply_track_trg();

-- -------------------------------------------------------------------------------------
-- 3. Campaign call schedule (null = fall back to workspace settings, then the campaign's
--    email send_days / send_window / timezone)
-- -------------------------------------------------------------------------------------
alter table public.campaigns add column if not exists voice_call_days    text[];
alter table public.campaigns add column if not exists voice_window_start text;
alter table public.campaigns add column if not exists voice_window_end   text;
alter table public.campaigns add column if not exists voice_timezone     text;
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'campaigns_voice_call_days_check') then
        alter table public.campaigns add constraint campaigns_voice_call_days_check
            check (voice_call_days is null or voice_call_days <@ '{mon,tue,wed,thu,fri,sat,sun}'::text[]);
        alter table public.campaigns add constraint campaigns_voice_window_check
            check ((voice_window_start is null or voice_window_start ~ '^\d{2}:\d{2}$')
               and (voice_window_end   is null or voice_window_end   ~ '^\d{2}:\d{2}$'));
    end if;
end;
$$;

-- Enrol one campaign_lead: one attempt per call step.
--  * day 0 = the day the lead joins (never in the past)
--  * each call keeps at least its gap (in days) after the previous call
--  * a call that lands on a non-preferred day moves to the next preferred day
--  * leads already reply-tracked, replied, unsubscribed or stopped are not scheduled
create or replace function public.voice_enroll_campaign_lead(p_campaign_lead_id uuid, p_start date default null)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    cl       public.campaign_leads%rowtype;
    c        public.campaigns%rowtype;
    vs       public.workspace_voice_settings%rowtype;
    l        public.leads%rowtype;
    s        record;
    v_tz     text;
    v_days   text[];
    v_start  text;
    v_day0   date;
    v_date   date;
    v_prev   date;
    v_prevo  int;
    v_i      int;
    v_n      int := 0;
    v_ins    int;
begin
    select * into cl from public.campaign_leads where id = p_campaign_lead_id;
    if cl.id is null then raise exception 'campaign_lead % not found', p_campaign_lead_id; end if;
    select * into c  from public.campaigns where id = cl.campaign_id;
    select * into l  from public.leads where id = cl.lead_id;
    select * into vs from public.workspace_voice_settings where workspace_id = cl.workspace_id;
    if l.call_reply_track or cl.status in ('replied', 'unsubscribed') or cl.voice_stopped_at is not null then
        return 0;
    end if;

    v_tz    := coalesce(c.voice_timezone, vs.timezone, c.timezone, 'UTC');
    v_days  := coalesce(c.voice_call_days, vs.call_days, c.send_days, '{mon,tue,wed,thu,fri,sat,sun}'::text[]);
    v_start := coalesce(c.voice_window_start, vs.call_window_start, c.send_window_start, '09:00');
    v_day0  := coalesce(p_start, greatest((cl.created_at at time zone v_tz)::date, (now() at time zone v_tz)::date));

    for s in select * from public.campaign_call_steps where campaign_id = cl.campaign_id and enabled order by call_no loop
        v_date := v_day0 + s.day_offset;
        if v_prev is not null then
            v_date := greatest(v_date, v_prev + (s.day_offset - v_prevo));
        end if;
        v_i := 0;
        while not (lower(to_char(v_date, 'dy')) = any (v_days)) and v_i < 7 loop
            v_date := v_date + 1;
            v_i := v_i + 1;
        end loop;

        insert into public.voice_call_attempts (workspace_id, campaign_id, campaign_lead_id, lead_id, step_id, call_no, scheduled_for)
        values (cl.workspace_id, cl.campaign_id, cl.id, cl.lead_id, s.id, s.call_no,
                (v_date::timestamp + coalesce(s.send_time, v_start)::time) at time zone v_tz)
        on conflict (campaign_lead_id, call_no) do nothing;
        get diagnostics v_ins = row_count;
        v_n := v_n + v_ins;

        v_prev  := v_date;
        v_prevo := s.day_offset;
    end loop;
    return v_n;
end;
$$;

-- After the call schedule of a campaign changes: drop the calls not made yet and re-plan
-- them (day 0 = today for leads already in the campaign).
create or replace function public.voice_reschedule_campaign(p_campaign_id uuid) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_total int := 0;
begin
    delete from public.voice_call_attempts where campaign_id = p_campaign_id and status = 'scheduled';
    for r in select id from public.campaign_leads where campaign_id = p_campaign_id loop
        v_total := v_total + public.voice_enroll_campaign_lead(r.id);
    end loop;
    return v_total;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 4. Scheduler: same as before + campaign call schedule + never call reply-tracked leads
-- -------------------------------------------------------------------------------------
create or replace function public.voice_claim_due_calls(p_limit int default 100)
returns table (
    attempt_id uuid, workspace_id uuid, campaign_id uuid, campaign_lead_id uuid, lead_id uuid, call_no int,
    customer_phone text, customer_name text, first_name text, last_name text, company text, email text,
    job_title text, custom_fields jsonb, assistant_id text, phone_number_id text,
    ring_timeout_seconds int, max_call_seconds int, vapi_api_key text
)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
    s        record;
    v_tz     text;
    v_active int;
    v_today  int;
    v_take   int;
    v_got    int;
    v_total  int := 0;
    v_key    text;
begin
    for s in
        select vs.* from public.workspace_voice_settings vs
         where vs.enabled and not vs.paused
         order by random()
    loop
        exit when v_total >= p_limit;
        v_key := public.voice_get_credential(s.workspace_id, 'vapi') ->> 'apiKey';
        continue when v_key is null;

        perform pg_advisory_xact_lock(hashtext('voice:' || s.workspace_id::text));

        v_tz := coalesce(s.timezone, 'UTC');
        select count(*) into v_active from public.voice_call_attempts a
         where a.workspace_id = s.workspace_id and a.status in ('dialing', 'ringing', 'in_progress') and not a.slot_released;
        select count(*) into v_today from public.voice_call_attempts a
         where a.workspace_id = s.workspace_id
           and a.claimed_at >= (date_trunc('day', now() at time zone v_tz) at time zone v_tz);

        v_take := least(s.max_concurrent - v_active, s.daily_cap - v_today, p_limit - v_total);
        continue when v_take <= 0;

        return query
        with picked as (
            select a.id
              from public.voice_call_attempts a
              join public.campaigns c       on c.id = a.campaign_id
              join public.campaign_leads cl on cl.id = a.campaign_lead_id
              join public.leads l           on l.id = a.lead_id
             where a.workspace_id = s.workspace_id and a.status = 'scheduled' and a.scheduled_for <= now()
               and c.status = 'active' and c.voice_enabled
               and cl.status not in ('replied', 'unsubscribed') and cl.voice_stopped_at is null
               and not l.call_reply_track
               and public.voice_normalize_phone(l.phone) is not null
               and public.voice_in_window(coalesce(c.voice_timezone, s.timezone, c.timezone),
                                          coalesce(c.voice_call_days, s.call_days, c.send_days),
                                          coalesce(c.voice_window_start, s.call_window_start, c.send_window_start),
                                          coalesce(c.voice_window_end, s.call_window_end, c.send_window_end))
               and not exists (select 1 from public.voice_call_attempts p
                                where (p.lead_id = a.lead_id and p.status in ('dialing', 'ringing', 'in_progress'))
                                   or (p.campaign_lead_id = a.campaign_lead_id and p.call_no < a.call_no and p.status = 'scheduled'))
             order by a.scheduled_for, a.call_no
             limit v_take
             for update of a skip locked
        ), upd as (
            update public.voice_call_attempts a
               set status = 'dialing', claimed_at = now(), attempts = a.attempts + 1, error = null
              from picked where a.id = picked.id
            returning a.*
        )
        select u.id, u.workspace_id, u.campaign_id, u.campaign_lead_id, u.lead_id, u.call_no,
               public.voice_normalize_phone(l.phone),
               nullif(trim(concat_ws(' ', l.first_name, l.last_name)), ''),
               l.first_name, l.last_name, l.company, l.email, l.job_title, l.custom_fields,
               coalesce(st.assistant_id, c.voice_assistant_id, s.default_assistant_id),
               coalesce(c.voice_phone_number_id, s.default_phone_number_id),
               s.ring_timeout_seconds, s.max_call_seconds, v_key
          from upd u
          join public.leads l on l.id = u.lead_id
          join public.campaigns c on c.id = u.campaign_id
          left join public.campaign_call_steps st on st.id = u.step_id;

        get diagnostics v_got = row_count;
        v_total := v_total + v_got;
    end loop;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 5. Views for the app
-- -------------------------------------------------------------------------------------
-- One row per lead in a campaign, with every call_N as a JSON array
create or replace view public.voice_campaign_lead_status as
select cl.id as campaign_lead_id, cl.workspace_id, cl.campaign_id, cl.lead_id,
       l.first_name, l.last_name, l.company, l.phone, l.email,
       cl.status as email_status, cl.crm_status, cl.voice_lead_status, cl.last_sentiment,
       cl.first_call_at, cl.first_connected_at, cl.first_failed_at, cl.last_call_at, cl.last_call_status,
       cl.total_calls, cl.connected_calls, cl.voice_stopped_at, cl.voice_stop_reason,
       l.call_reply_track, l.call_reply_tracked_at, l.call_reply_duration_seconds, l.call_reply_call_id,
       cl.created_at,
       (select min(a.scheduled_for) from public.voice_call_attempts a
         where a.campaign_lead_id = cl.id and a.status = 'scheduled') as next_call_at,
       coalesce((select jsonb_agg(jsonb_build_object(
                    'call_no', a.call_no, 'status', a.status, 'scheduled_for', a.scheduled_for,
                    'started_at', a.started_at, 'ended_at', a.ended_at, 'sentiment', coalesce(vc.sentiment, a.sentiment),
                    'note', coalesce(vc.note, a.note), 'call_id', a.vapi_call_id, 'error', a.error,
                    'duration_seconds', vc.duration_seconds, 'recording_url', vc.recording_url,
                    'lead_status', vc.lead_status, 'call_reply_track', vc.call_reply_track) order by a.call_no)
                   from public.voice_call_attempts a
                   left join public.voice_calls vc on vc.call_id = a.vapi_call_id
                  where a.campaign_lead_id = cl.id), '[]'::jsonb) as calls
  from public.campaign_leads cl
  join public.leads l on l.id = cl.lead_id;

-- One row per campaign with live numbers
create or replace view public.voice_campaign_stats as
select c.id as campaign_id, c.workspace_id,
       (select count(*) from public.campaign_leads cl where cl.campaign_id = c.id) as leads,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'scheduled') as scheduled,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'scheduled' and a.scheduled_for <= now()) as due_now,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status in ('dialing', 'ringing', 'in_progress')) as live,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status in ('completed', 'no_answer', 'busy', 'voicemail', 'failed')) as dialed,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'completed') as connected,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'no_answer') as no_answer,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'voicemail') as voicemail,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'failed') as failed,
       (select count(*) from public.campaign_leads cl where cl.campaign_id = c.id and cl.call_reply_track) as reply_tracked,
       (select count(*) from public.voice_calls vc where vc.campaign_id = c.id and vc.is_positive) as positive
  from public.campaigns c
 where c.voice_enabled;

alter view public.voice_campaign_lead_status set (security_invoker = true);
alter view public.voice_campaign_stats       set (security_invoker = true);

do $$
declare f text;
begin
    foreach f in array array[
        'public.voice_enroll_campaign_lead(uuid,date)',
        'public.voice_reschedule_campaign(uuid)',
        'public.voice_claim_due_calls(int)'
    ] loop
        execute format('revoke all on function %s from public, anon, authenticated', f);
        execute format('grant execute on function %s to service_role', f);
    end loop;
end;
$$;
