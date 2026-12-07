-- =====================================================================================
-- ScalePods SaaS — Voice layer on top of the existing outreach schema
-- Run in the Supabase SQL editor. Safe to re-run.
--
-- Reuses your existing tables (nothing in them is dropped or renamed):
--   workspaces      + plan_id                                   (plan limits)
--   campaigns       + voice_enabled, voice_assistant_id, voice_phone_number_id, cadence_days
--   campaign_leads  + voice roll-ups (first_call_at, first_connected_at, first_failed_at,
--                     last_call_at, total_calls, last_sentiment, ...)
--   leads           (phone is read from here; it must include the country code)
--
-- New voice tables:
--   plan_limits, workspace_credentials (Vault-encrypted keys), workspace_voice_settings,
--   campaign_call_steps (call_1..call_N on day X of the loop), voice_call_attempts (queue),
--   voice_calls (one row per Vapi call: transcript, recording, sentiment, note ...),
--   voice_webhook_events
--
-- Who calls what
--   App                    voice_set_credential(), workspace_voice_settings, campaign_call_steps,
--                          voice_enroll_campaign() (also automatic when a campaign_lead is added)
--   n8n call scheduler     voice_claim_due_calls() -> Vapi POST /call -> voice_mark_call_started()
--                          / voice_fail_dial()
--   n8n fetch live calls   voice_inflight_calls() -> Vapi GET /call -> voice_mark_call_live() /
--                          voice_complete_call()   + voice_sweep_stale_calls()
--   n8n call sentiment     Vapi end-of-call-report -> Claude -> voice_complete_call()
-- =====================================================================================

create extension if not exists pgcrypto;
create extension if not exists supabase_vault with schema vault;

-- -------------------------------------------------------------------------------------
-- 0. Remove the sp_* objects created by the previous version of this script
-- -------------------------------------------------------------------------------------
drop view if exists public.sp_voice_live_counters, public.sp_lead_voice_timeline, public.sp_voice_call_analyses cascade;
drop function if exists
    public.sp_set_workspace_credential(text, text, jsonb, jsonb, text),
    public.sp_get_workspace_credential(text, text, text),
    public.sp_delete_workspace_credential(text, text, text),
    public.sp_verify_workspace_token(text, text),
    public.sp_get_voice_runtime(text),
    public.sp_enroll_lead(uuid, uuid, date),
    public.sp_stop_lead(uuid, text, text),
    public.sp_claim_due_voice_calls(int),
    public.sp_mark_voice_call_started(uuid, text, text, jsonb),
    public.sp_fail_voice_dial(uuid, text, boolean),
    public.sp_complete_voice_call(jsonb),
    public.sp_voice_inflight_calls(),
    public.sp_mark_voice_call_live(text, text),
    public.sp_sweep_stale_voice_calls(),
    public.sp_vapi_outcome_from_reason(text),
    public.sp_voice_tz(text) cascade;
drop table if exists
    public.sp_voice_webhook_events, public.sp_voice_calls, public.sp_outreach_touches,
    public.sp_leads, public.sp_cadence_steps, public.sp_campaigns, public.sp_voice_settings,
    public.sp_workspace_credentials, public.sp_workspaces, public.sp_plan_limits,
    public.sp_voice_call_analyses_legacy cascade;
drop function if exists public.sp_validate_cadence_step() cascade;
drop function if exists public.sp_set_updated_at() cascade;
delete from vault.secrets where name like 'ws:ws\_%';   -- secrets stored by the old version, if any

-- -------------------------------------------------------------------------------------
-- helpers
-- -------------------------------------------------------------------------------------
create or replace function public.voice_set_updated_at() returns trigger
language plpgsql as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

-- '+974 5555-0001' -> '+97455550001'; anything without 8–15 digits -> null.
-- Numbers must already include the country code (same rule as the old Maqsam flow).
create or replace function public.voice_normalize_phone(p text) returns text
language sql immutable as $$
    select case when length(d) between 8 and 15 and d !~ '^0' then '+' || d end
      from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

-- Is "now" inside a calling window? Days use your campaigns format: {mon,tue,...}
create or replace function public.voice_in_window(p_tz text, p_days text[], p_start text, p_end text) returns boolean
language plpgsql stable as $$
declare
    v_local timestamp := now() at time zone coalesce(nullif(p_tz, ''), 'UTC');
    v_t     time := v_local::time;
    v_s     time := coalesce(nullif(p_start, ''), '09:00')::time;
    v_e     time := coalesce(nullif(p_end, ''), '18:00')::time;
begin
    if p_days is not null and not (lower(to_char(v_local, 'dy')) = any (p_days)) then
        return false;
    end if;
    if v_s < v_e then return v_t >= v_s and v_t < v_e; end if;
    return v_t >= v_s or v_t < v_e;            -- overnight window (24h when start = end)
end;
$$;

-- Vapi endedReason -> our outcome
create or replace function public.voice_outcome_from_reason(p_reason text) returns text
language sql immutable as $$
    select case
        when p_reason is null then null
        when p_reason ilike '%voicemail%' then 'voicemail'
        when p_reason ilike '%busy%' then 'busy'
        when p_reason ilike '%did-not-answer%' or p_reason ilike '%no-answer%'
          or p_reason = 'manually-canceled' or p_reason ilike '%ring-timeout%' then 'no_answer'
        when p_reason ilike '%failed-to-connect%' or p_reason ilike 'pipeline-error%'
          or p_reason ilike '%error%' or p_reason ilike '%invalid%' then 'failed'
        else 'completed'
    end;
$$;

-- AI lead status / sentiment -> your campaign_leads.crm_status values
create or replace function public.voice_crm_status(p_lead_status text, p_sentiment text) returns text
language sql immutable as $$
    select case
        when coalesce(p_lead_status, '') ~* 'meeting|booked|appointment' then 'meeting_booked'
        when coalesce(p_lead_status, '') ~* 'wrong' then 'wrong_person'
        when coalesce(p_lead_status, '') ~* 'not.?interested|dnd'
          or coalesce(p_sentiment, '') ~* '^(dnd|negative)$' then 'not_interested'
        when coalesce(p_lead_status, '') ~* 'interested|callback'
          or coalesce(p_sentiment, '') ~* '^positive$' then 'interested'
    end;
$$;

-- -------------------------------------------------------------------------------------
-- 1. Plans + workspaces.plan_id
-- -------------------------------------------------------------------------------------
create table if not exists public.plan_limits (
    plan_id               text primary key check (plan_id in ('basic', 'growth', 'enterprise')),
    max_calls_per_lead    int not null,     -- how many call_N steps a campaign may have
    max_cadence_days      int not null,     -- length of the outreach loop
    max_concurrent_calls  int not null,
    max_daily_calls       int not null,
    voice_minutes         int not null,     -- monthly
    max_agents            int not null,
    max_numbers           int not null
);
insert into public.plan_limits values
    ('basic',       3, 30,  2,  100,  100,  1,  1),
    ('growth',      6, 30, 10, 1000, 1000,  5,  5),
    ('enterprise', 10, 60, 30, 5000, 5000, 25, 25)
on conflict (plan_id) do update set
    max_calls_per_lead = excluded.max_calls_per_lead, max_cadence_days = excluded.max_cadence_days,
    max_concurrent_calls = excluded.max_concurrent_calls, max_daily_calls = excluded.max_daily_calls,
    voice_minutes = excluded.voice_minutes, max_agents = excluded.max_agents, max_numbers = excluded.max_numbers;

alter table public.workspaces add column if not exists plan_id text not null default 'basic';
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'workspaces_plan_id_fkey') then
        alter table public.workspaces add constraint workspaces_plan_id_fkey
            foreign key (plan_id) references public.plan_limits (plan_id);
    end if;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 2. Credentials (Vapi, Twilio, ...). Secret values are encrypted in Supabase Vault;
--    read/write only through voice_set_credential() / voice_get_credential().
-- -------------------------------------------------------------------------------------
create table if not exists public.workspace_credentials (
    id            uuid primary key default gen_random_uuid(),
    workspace_id  uuid not null references public.workspaces (id) on delete cascade,
    provider      text not null check (provider in ('vapi', 'twilio', 'anthropic', 'openai', 'zoho', 'meta_whatsapp', 'other')),
    label         text not null default 'default',
    secret_id     uuid not null,                  -- vault.secrets.id
    public_meta   jsonb not null default '{}',    -- non-secret info, e.g. {"accountType":"Trial"}
    status        text not null default 'connected' check (status in ('connected', 'invalid', 'revoked')),
    verified_at   timestamptz,
    last_error    text,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    unique (workspace_id, provider, label)
);
drop trigger if exists trg_workspace_credentials_updated on public.workspace_credentials;
create trigger trg_workspace_credentials_updated before update on public.workspace_credentials
    for each row execute function public.voice_set_updated_at();

-- p_secret: vapi {"apiKey":"..."} · twilio {"accountSid":"AC..","authToken":".."}
create or replace function public.voice_set_credential(
    p_workspace_id uuid, p_provider text, p_secret jsonb, p_meta jsonb default '{}', p_label text default 'default'
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_row  public.workspace_credentials%rowtype;
    v_name text := format('wsc:%s:%s:%s', p_workspace_id, p_provider, p_label);
begin
    select * into v_row from public.workspace_credentials
     where workspace_id = p_workspace_id and provider = p_provider and label = p_label;
    if v_row.id is null then
        insert into public.workspace_credentials (workspace_id, provider, label, secret_id, public_meta, verified_at)
        values (p_workspace_id, p_provider, p_label,
                vault.create_secret(p_secret::text, v_name, 'ScalePods workspace credential'),
                coalesce(p_meta, '{}'), now())
        returning id into v_row.id;
    else
        perform vault.update_secret(v_row.secret_id, p_secret::text, v_name, 'ScalePods workspace credential');
        update public.workspace_credentials
           set public_meta = coalesce(p_meta, public_meta), status = 'connected', verified_at = now(), last_error = null
         where id = v_row.id;
    end if;
    return v_row.id;
end;
$$;

create or replace function public.voice_get_credential(p_workspace_id uuid, p_provider text, p_label text default 'default')
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select ds.decrypted_secret::jsonb
      from public.workspace_credentials c
      join vault.decrypted_secrets ds on ds.id = c.secret_id
     where c.workspace_id = p_workspace_id and c.provider = p_provider and c.label = p_label
       and c.status = 'connected';
$$;

create or replace function public.voice_delete_credential(p_workspace_id uuid, p_provider text, p_label text default 'default')
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_secret uuid;
begin
    delete from public.workspace_credentials
     where workspace_id = p_workspace_id and provider = p_provider and label = p_label
    returning secret_id into v_secret;
    if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
end;
$$;

-- -------------------------------------------------------------------------------------
-- 3. Workspace voice settings (everything the Voice UI configures)
--    timezone / call_days / call window left null = use the campaign's own
--    timezone, send_days, send_window_start/end.
-- -------------------------------------------------------------------------------------
create table if not exists public.workspace_voice_settings (
    workspace_id            uuid primary key references public.workspaces (id) on delete cascade,
    enabled                 boolean not null default false,       -- scheduler only dials when true
    paused                  boolean not null default false,
    default_assistant_id    text,                                 -- Vapi assistant id
    default_phone_number_id text,                                 -- Vapi phone-number id (caller ID)
    timezone                text,                                 -- null = campaign timezone
    call_days               text[],                               -- null = campaign send_days, e.g. {mon,tue,wed}
    call_window_start       text,                                 -- 'HH:MM', null = campaign send_window_start
    call_window_end         text,                                 -- 'HH:MM', null = campaign send_window_end
    max_concurrent          int  not null default 2  check (max_concurrent between 1 and 100),
    daily_cap               int  not null default 100 check (daily_cap between 0 and 100000),
    ring_timeout_seconds    int  not null default 16 check (ring_timeout_seconds between 10 and 60),
    max_call_seconds        int  not null default 300 check (max_call_seconds between 30 and 3600),
    stale_after_seconds     int  not null default 420,
    -- call analysis (sentiment workflow)
    analysis_prompt         text,                                 -- null = built-in rubric
    sentiment_labels        text[] not null default '{positive,neutral,negative,dnd,voicemail,gatekeeper,ai_screener,no_answer}',
    lead_statuses           text[] not null default '{Interested,Callback,Meeting Booked,Not Interested,DND,Voicemail,No Answer,Wrong Number}',
    positive_labels         text[] not null default '{positive}',
    short_call_seconds      int  not null default 10,
    stop_on_positive        boolean not null default true,        -- stop further calls once positive
    stop_on_dnd             boolean not null default true,
    stop_email_on_positive  boolean not null default true,        -- also mark campaign_lead 'replied' so emails stop
    alert_webhook_url       text,                                 -- fired on positive calls
    crm_webhook_url         text,                                 -- fired on every analysed call
    webhook_token           text not null default encode(gen_random_bytes(24), 'hex'),
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    check (call_days is null or call_days <@ '{mon,tue,wed,thu,fri,sat,sun}'::text[]),
    check (call_window_start is null or call_window_start ~ '^\d{2}:\d{2}$'),
    check (call_window_end is null or call_window_end ~ '^\d{2}:\d{2}$')
);
drop trigger if exists trg_workspace_voice_settings_updated on public.workspace_voice_settings;
create trigger trg_workspace_voice_settings_updated before update on public.workspace_voice_settings
    for each row execute function public.voice_set_updated_at();

-- -------------------------------------------------------------------------------------
-- 4. Campaign voice config + call steps (call_1 on day 0, call_2 on day 2 ...)
--    Kept separate from campaign_steps so your email sender never sees call steps.
-- -------------------------------------------------------------------------------------
alter table public.campaigns add column if not exists voice_enabled         boolean not null default false;
alter table public.campaigns add column if not exists voice_assistant_id    text;   -- overrides workspace default
alter table public.campaigns add column if not exists voice_phone_number_id text;   -- overrides workspace default
alter table public.campaigns add column if not exists cadence_days          int not null default 30;

create table if not exists public.campaign_call_steps (
    id            uuid primary key default gen_random_uuid(),
    workspace_id  uuid not null references public.workspaces (id) on delete cascade,
    campaign_id   uuid not null references public.campaigns (id) on delete cascade,
    call_no       int  not null check (call_no >= 1),        -- N in call_N
    day_offset    int  not null check (day_offset >= 0),     -- day of the loop (0 = day the lead joins)
    send_time     text check (send_time is null or send_time ~ '^\d{2}:\d{2}$'),  -- null = window start
    assistant_id  text,                                      -- optional per-call override (e.g. follow-up script)
    enabled       boolean not null default true,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    unique (campaign_id, call_no)
);
create index if not exists idx_campaign_call_steps_campaign on public.campaign_call_steps (campaign_id);
drop trigger if exists trg_campaign_call_steps_updated on public.campaign_call_steps;
create trigger trg_campaign_call_steps_updated before update on public.campaign_call_steps
    for each row execute function public.voice_set_updated_at();

create or replace function public.voice_validate_call_step() returns trigger
language plpgsql as $$
declare
    v_days  int;
    v_limit public.plan_limits%rowtype;
    v_count int;
begin
    select c.cadence_days into v_days from public.campaigns c where c.id = new.campaign_id;
    select pl.* into v_limit from public.workspaces w join public.plan_limits pl on pl.plan_id = w.plan_id
     where w.id = new.workspace_id;
    if v_days > v_limit.max_cadence_days then
        raise exception 'Plan % allows cadences up to % days', v_limit.plan_id, v_limit.max_cadence_days;
    end if;
    if new.day_offset >= v_days then
        raise exception 'Call % is on day % but the cadence is % days', new.call_no, new.day_offset, v_days;
    end if;
    select count(*) into v_count from public.campaign_call_steps where campaign_id = new.campaign_id and id <> new.id;
    if v_count + 1 > v_limit.max_calls_per_lead then
        raise exception 'Plan % allows % calls per lead', v_limit.plan_id, v_limit.max_calls_per_lead;
    end if;
    return new;
end;
$$;
drop trigger if exists trg_campaign_call_steps_validate on public.campaign_call_steps;
create trigger trg_campaign_call_steps_validate before insert or update on public.campaign_call_steps
    for each row execute function public.voice_validate_call_step();

-- -------------------------------------------------------------------------------------
-- 5. Voice roll-ups on campaign_leads (dates of first call / first answer / first failure ...)
-- -------------------------------------------------------------------------------------
alter table public.campaign_leads add column if not exists first_call_at       timestamptz;  -- first dial
alter table public.campaign_leads add column if not exists first_connected_at  timestamptz;  -- first time a human answered
alter table public.campaign_leads add column if not exists first_failed_at     timestamptz;  -- first no-answer / busy / failed / voicemail
alter table public.campaign_leads add column if not exists last_call_at        timestamptz;
alter table public.campaign_leads add column if not exists last_call_status    text;
alter table public.campaign_leads add column if not exists last_sentiment      text;
alter table public.campaign_leads add column if not exists voice_lead_status   text;         -- AI lead status text
alter table public.campaign_leads add column if not exists total_calls         int not null default 0;
alter table public.campaign_leads add column if not exists connected_calls     int not null default 0;
alter table public.campaign_leads add column if not exists voice_stopped_at    timestamptz;
alter table public.campaign_leads add column if not exists voice_stop_reason   text;         -- positive | dnd | bad_number | manual

-- -------------------------------------------------------------------------------------
-- 6. Call attempts: one row per campaign_lead per call step = the scheduler queue
-- -------------------------------------------------------------------------------------
create table if not exists public.voice_call_attempts (
    id                uuid primary key default gen_random_uuid(),
    workspace_id      uuid not null references public.workspaces (id) on delete cascade,
    campaign_id       uuid not null references public.campaigns (id) on delete cascade,
    campaign_lead_id  uuid not null references public.campaign_leads (id) on delete cascade,
    lead_id           uuid not null references public.leads (id) on delete cascade,
    step_id           uuid references public.campaign_call_steps (id) on delete set null,
    call_no           int  not null,                         -- N in call_N
    scheduled_for     timestamptz not null,
    status            text not null default 'scheduled' check (status in (
                          'scheduled',                               -- waiting for its day / window
                          'dialing', 'ringing', 'in_progress',       -- in flight (holds a concurrency slot)
                          'completed', 'no_answer', 'busy', 'voicemail', 'failed',
                          'cancelled', 'skipped')),
    attempts          int  not null default 0,               -- dial tries (transient errors retry)
    claimed_at        timestamptz,
    started_at        timestamptz,
    ended_at          timestamptz,
    vapi_call_id      text,
    slot_released     boolean not null default false,
    outcome           text,
    sentiment         text,
    note              text,
    error             text,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    unique (campaign_lead_id, call_no)
);
create index if not exists idx_vca_due      on public.voice_call_attempts (workspace_id, scheduled_for) where status = 'scheduled';
create index if not exists idx_vca_inflight on public.voice_call_attempts (workspace_id) where status in ('dialing', 'ringing', 'in_progress');
create index if not exists idx_vca_claimed  on public.voice_call_attempts (workspace_id, claimed_at);
create index if not exists idx_vca_call     on public.voice_call_attempts (vapi_call_id) where vapi_call_id is not null;
create index if not exists idx_vca_lead     on public.voice_call_attempts (lead_id);
drop trigger if exists trg_voice_call_attempts_updated on public.voice_call_attempts;
create trigger trg_voice_call_attempts_updated before update on public.voice_call_attempts
    for each row execute function public.voice_set_updated_at();

-- -------------------------------------------------------------------------------------
-- 7. Voice calls: one row per Vapi call (transcript, recording, sentiment, 5–6 line note)
-- -------------------------------------------------------------------------------------
create table if not exists public.voice_calls (
    call_id               text primary key,             -- Vapi call id
    workspace_id          uuid not null references public.workspaces (id) on delete cascade,
    attempt_id            uuid references public.voice_call_attempts (id) on delete set null,
    campaign_id           uuid references public.campaigns (id) on delete set null,
    campaign_lead_id      uuid references public.campaign_leads (id) on delete set null,
    lead_id               uuid references public.leads (id) on delete set null,
    call_no               int,                          -- N in call_N (null for inbound / test calls)
    source                text not null default 'scheduler' check (source in ('scheduler', 'manual', 'test', 'inbound')),
    assistant_id          text,
    assistant_name        text,
    phone_number_id       text,
    direction             text,                         -- outboundPhoneCall | inboundPhoneCall | webCall
    customer_phone        text,
    customer_name         text,
    status                text,                         -- Vapi: queued | ringing | in-progress | forwarding | ended
    outcome_status        text,                         -- completed | no_answer | busy | voicemail | failed
    ended_reason          text,                         -- Vapi endedReason, verbatim
    connected             boolean,                      -- a human answered
    created_at            timestamptz not null default now(),
    started_at            timestamptz,
    ended_at              timestamptz,
    duration_seconds      numeric(10, 2),
    cost_usd              numeric(10, 4),
    cost_breakdown        jsonb,
    transcript            text,
    messages              jsonb,                        -- turn-by-turn artifact.messages
    summary               text,
    recording_url         text,
    stereo_recording_url  text,
    sentiment             text,                         -- positive | neutral | negative | dnd | voicemail | gatekeeper | ai_screener | no_answer
    lead_status           text,
    call_outcome          text,
    is_positive           boolean,
    is_voicemail          boolean,
    is_gatekeeper         boolean,
    is_ai_screener        boolean,
    note                  text,                         -- 5–6 line call summary
    appointment_time      text,
    next_action           text,
    interest_score        smallint check (interest_score between 0 and 100),
    analysis_status       text not null default 'pending' check (analysis_status in ('pending', 'done', 'skipped', 'failed')),
    analysis_error        text,
    analyzed_at           timestamptz,
    raw                   jsonb,
    updated_at            timestamptz not null default now()
);
create index if not exists idx_voice_calls_ws_started on public.voice_calls (workspace_id, started_at desc);
create index if not exists idx_voice_calls_ws_created on public.voice_calls (workspace_id, created_at desc);
create index if not exists idx_voice_calls_cl         on public.voice_calls (campaign_lead_id);
create index if not exists idx_voice_calls_lead       on public.voice_calls (lead_id);
create index if not exists idx_voice_calls_sentiment  on public.voice_calls (workspace_id, sentiment);
drop trigger if exists trg_voice_calls_updated on public.voice_calls;
create trigger trg_voice_calls_updated before update on public.voice_calls
    for each row execute function public.voice_set_updated_at();

create table if not exists public.voice_webhook_events (
    id            bigint generated always as identity primary key,
    workspace_id  uuid,
    call_id       text,
    type          text,
    received_at   timestamptz not null default now(),
    payload       jsonb
);
create index if not exists idx_voice_webhook_events_call on public.voice_webhook_events (call_id);
create index if not exists idx_voice_webhook_events_time on public.voice_webhook_events (received_at);

-- =====================================================================================
-- FUNCTIONS
-- =====================================================================================

create or replace function public.voice_verify_token(p_workspace_id uuid, p_token text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.workspace_voice_settings
                    where workspace_id = p_workspace_id and webhook_token = p_token);
$$;

-- Everything n8n needs for one workspace (settings + decrypted Vapi/Twilio keys)
create or replace function public.voice_get_runtime(p_workspace_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'workspace_id', w.id,
        'company',      w.name,
        'plan_id',      w.plan_id,
        'settings',     to_jsonb(vs) - 'workspace_id' - 'webhook_token',
        'vapi',         public.voice_get_credential(w.id, 'vapi'),
        'twilio',       public.voice_get_credential(w.id, 'twilio'))
      from public.workspaces w
      left join public.workspace_voice_settings vs on vs.workspace_id = w.id
     where w.id = p_workspace_id;
$$;

-- Create call_1..call_N attempts for one campaign_lead. Idempotent.
-- Day 0 = the date the lead joined the campaign (campaign timezone), unless p_start is given.
create or replace function public.voice_enroll_campaign_lead(p_campaign_lead_id uuid, p_start date default null)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    cl     public.campaign_leads%rowtype;
    c      public.campaigns%rowtype;
    vs     public.workspace_voice_settings%rowtype;
    v_tz   text;
    v_day0 date;
    v_n    int;
begin
    select * into cl from public.campaign_leads where id = p_campaign_lead_id;
    if cl.id is null then raise exception 'campaign_lead % not found', p_campaign_lead_id; end if;
    select * into c from public.campaigns where id = cl.campaign_id;
    select * into vs from public.workspace_voice_settings where workspace_id = cl.workspace_id;

    v_tz   := coalesce(vs.timezone, c.timezone, 'UTC');
    v_day0 := coalesce(p_start, (cl.created_at at time zone v_tz)::date);

    insert into public.voice_call_attempts (workspace_id, campaign_id, campaign_lead_id, lead_id, step_id, call_no, scheduled_for)
    select cl.workspace_id, cl.campaign_id, cl.id, cl.lead_id, s.id, s.call_no,
           ((v_day0 + s.day_offset)::timestamp
             + coalesce(s.send_time, vs.call_window_start, c.send_window_start, '09:00')::time) at time zone v_tz
      from public.campaign_call_steps s
     where s.campaign_id = cl.campaign_id and s.enabled
    on conflict (campaign_lead_id, call_no) do nothing;
    get diagnostics v_n = row_count;
    return v_n;
end;
$$;

-- Enrol every lead of a campaign (run after adding/changing call steps). Returns attempts created.
create or replace function public.voice_enroll_campaign(p_campaign_id uuid) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_total int := 0;
begin
    for r in select id from public.campaign_leads where campaign_id = p_campaign_id loop
        v_total := v_total + public.voice_enroll_campaign_lead(r.id);
    end loop;
    return v_total;
end;
$$;

-- Auto-enrol: a lead added to a voice-enabled campaign gets its calls scheduled immediately
create or replace function public.voice_on_campaign_lead_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if exists (select 1 from public.campaigns where id = new.campaign_id and voice_enabled) then
        perform public.voice_enroll_campaign_lead(new.id);
    end if;
    return new;
end;
$$;
drop trigger if exists trg_campaign_leads_voice_enroll on public.campaign_leads;
create trigger trg_campaign_leads_voice_enroll after insert on public.campaign_leads
    for each row execute function public.voice_on_campaign_lead_insert();

-- Stop all remaining calls for a campaign_lead
create or replace function public.voice_stop_campaign_lead(p_campaign_lead_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    update public.campaign_leads
       set voice_stopped_at = coalesce(voice_stopped_at, now()), voice_stop_reason = coalesce(voice_stop_reason, p_reason)
     where id = p_campaign_lead_id;
    update public.voice_call_attempts set status = 'cancelled', note = coalesce(note, 'cancelled: ' || p_reason)
     where campaign_lead_id = p_campaign_lead_id and status = 'scheduled';
end;
$$;

-- -------------------------------------------------------------------------------------
-- SCHEDULER — atomically claims due calls across all workspaces.
-- Honors: workspace enabled/paused, campaign active + voice_enabled, calling window
-- (workspace override or the campaign's timezone/send_days/window), max_concurrent,
-- daily_cap, call order (call_N only after call_N-1 finished), replied/unsubscribed/
-- stopped leads, and never rings the same person twice at once (across campaigns).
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
               and public.voice_normalize_phone(l.phone) is not null
               and public.voice_in_window(coalesce(s.timezone, c.timezone), coalesce(s.call_days, c.send_days),
                                          coalesce(s.call_window_start, c.send_window_start),
                                          coalesce(s.call_window_end, c.send_window_end))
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

-- After Vapi POST /call succeeded
create or replace function public.voice_mark_call_started(
    p_attempt_id uuid, p_call_id text, p_vapi_status text default 'queued', p_raw jsonb default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.voice_call_attempts%rowtype;
begin
    update public.voice_call_attempts
       set vapi_call_id = p_call_id, status = 'ringing', started_at = coalesce(started_at, now())
     where id = p_attempt_id and status = 'dialing'
    returning * into a;
    if a.id is null then return; end if;

    insert into public.voice_calls (call_id, workspace_id, attempt_id, campaign_id, campaign_lead_id, lead_id, call_no,
                                    source, customer_phone, customer_name, status, raw)
    select p_call_id, a.workspace_id, a.id, a.campaign_id, a.campaign_lead_id, a.lead_id, a.call_no, 'scheduler',
           public.voice_normalize_phone(l.phone), nullif(trim(concat_ws(' ', l.first_name, l.last_name)), ''),
           p_vapi_status, p_raw
      from public.leads l where l.id = a.lead_id
    on conflict (call_id) do nothing;

    update public.campaign_leads set first_call_at = coalesce(first_call_at, now()) where id = a.campaign_lead_id;
end;
$$;

-- Vapi POST /call failed. p_requeue = true for transient errors (retried in 5 min, max 3 tries).
create or replace function public.voice_fail_dial(p_attempt_id uuid, p_error text, p_requeue boolean default false)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.voice_call_attempts%rowtype;
begin
    select * into a from public.voice_call_attempts where id = p_attempt_id for update;
    if a.id is null or a.status not in ('dialing', 'ringing') then return; end if;

    if p_requeue and a.attempts < 3 then
        update public.voice_call_attempts
           set status = 'scheduled', claimed_at = null, error = left(p_error, 1000), scheduled_for = now() + interval '5 minutes'
         where id = a.id;
        return;
    end if;

    update public.voice_call_attempts
       set status = 'failed', error = left(p_error, 1000), ended_at = now(), slot_released = true, outcome = 'dial_failed'
     where id = a.id;
    update public.campaign_leads
       set first_failed_at = coalesce(first_failed_at, now()), last_call_at = now(),
           last_call_status = 'failed', total_calls = total_calls + 1
     where id = a.campaign_lead_id;
    if p_error ~* 'invalid.*number|not a valid phone' then
        perform public.voice_stop_campaign_lead(a.campaign_lead_id, 'bad_number');
    end if;
end;
$$;

-- -------------------------------------------------------------------------------------
-- FINALISE A CALL — idempotent; called by the live-call fetcher (status, duration, slot
-- release) AND by the sentiment workflow (analysis). Null fields never overwrite data.
-- Roll-ups on campaign_leads are counted exactly once.
-- -------------------------------------------------------------------------------------
create or replace function public.voice_complete_call(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_call_id  text := nullif(p ->> 'call_id', '');
    v_ws_in    uuid := (nullif(p ->> 'workspace_id', ''))::uuid;
    a          public.voice_call_attempts%rowtype;
    v_prev     public.voice_calls%rowtype;
    vs         public.workspace_voice_settings%rowtype;
    v_ws       uuid;
    v_cl       uuid;
    v_lead     uuid;
    v_status   text;
    v_was_open boolean := false;
    v_sent     text := nullif(p ->> 'sentiment', '');
    v_lstatus  text := nullif(p ->> 'lead_status', '');
    v_positive boolean := (nullif(p ->> 'is_positive', ''))::boolean;
    v_vm       boolean := (nullif(p ->> 'is_voicemail', ''))::boolean;
    v_started  timestamptz := (nullif(p ->> 'started_at', ''))::timestamptz;
    v_ended    timestamptz := (nullif(p ->> 'ended_at', ''))::timestamptz;
    v_crm      text;
    v_stopped  text;
begin
    if v_call_id is null then raise exception 'call_id is required'; end if;

    select * into v_prev from public.voice_calls where call_id = v_call_id;
    if nullif(p ->> 'attempt_id', '') is not null then
        select * into a from public.voice_call_attempts where id = (p ->> 'attempt_id')::uuid for update;
    end if;
    if a.id is null then
        select * into a from public.voice_call_attempts where vapi_call_id = v_call_id for update;
    end if;
    if a.id is null and v_prev.attempt_id is not null then
        select * into a from public.voice_call_attempts where id = v_prev.attempt_id for update;
    end if;

    v_ws := coalesce(a.workspace_id, v_prev.workspace_id, v_ws_in);
    if v_ws is null then raise exception 'workspace unknown for call %', v_call_id; end if;
    if v_ws_in is not null and v_ws_in <> v_ws then
        raise exception 'call % does not belong to workspace %', v_call_id, v_ws_in;
    end if;
    select * into vs from public.workspace_voice_settings where workspace_id = v_ws;

    v_status := case when v_vm then 'voicemail'
                     else coalesce(nullif(p ->> 'outcome_status', ''), public.voice_outcome_from_reason(p ->> 'ended_reason'), v_prev.outcome_status) end;
    v_cl   := coalesce(a.campaign_lead_id, v_prev.campaign_lead_id);
    v_lead := coalesce(a.lead_id, v_prev.lead_id,
                (select l.id from public.leads l where l.workspace_id = v_ws
                    and public.voice_normalize_phone(l.phone) = public.voice_normalize_phone(p ->> 'customer_phone') limit 1));

    insert into public.voice_calls as vc (
        call_id, workspace_id, attempt_id, campaign_id, campaign_lead_id, lead_id, call_no, source,
        assistant_id, assistant_name, phone_number_id, direction, customer_phone, customer_name,
        status, outcome_status, ended_reason, connected, started_at, ended_at, duration_seconds,
        cost_usd, cost_breakdown, transcript, messages, summary, recording_url, stereo_recording_url,
        sentiment, lead_status, call_outcome, is_positive, is_voicemail, is_gatekeeper, is_ai_screener,
        note, appointment_time, next_action, interest_score, analysis_status, analysis_error, analyzed_at, raw
    ) values (
        v_call_id, v_ws, a.id, a.campaign_id, v_cl, v_lead, a.call_no,
        coalesce(nullif(p ->> 'source', ''), case when a.id is null then 'manual' else 'scheduler' end),
        nullif(p ->> 'assistant_id', ''), nullif(p ->> 'assistant_name', ''), nullif(p ->> 'phone_number_id', ''),
        nullif(p ->> 'direction', ''), nullif(p ->> 'customer_phone', ''), nullif(p ->> 'customer_name', ''),
        coalesce(nullif(p ->> 'vapi_status', ''), 'ended'), v_status, nullif(p ->> 'ended_reason', ''),
        case when v_status is null then null else v_status = 'completed' end,
        v_started, v_ended, (nullif(p ->> 'duration_seconds', ''))::numeric, (nullif(p ->> 'cost_usd', ''))::numeric,
        p -> 'cost_breakdown', nullif(p ->> 'transcript', ''), p -> 'messages', nullif(p ->> 'summary', ''),
        nullif(p ->> 'recording_url', ''), nullif(p ->> 'stereo_recording_url', ''),
        v_sent, v_lstatus, nullif(p ->> 'call_outcome', ''), v_positive, v_vm,
        (nullif(p ->> 'is_gatekeeper', ''))::boolean, (nullif(p ->> 'is_ai_screener', ''))::boolean,
        nullif(p ->> 'note', ''), nullif(p ->> 'appointment_time', ''), nullif(p ->> 'next_action', ''),
        (nullif(p ->> 'interest_score', ''))::smallint,
        coalesce(nullif(p ->> 'analysis_status', ''), 'pending'), nullif(p ->> 'analysis_error', ''),
        (nullif(p ->> 'analyzed_at', ''))::timestamptz, p -> 'raw'
    )
    on conflict (call_id) do update set
        attempt_id           = coalesce(vc.attempt_id, excluded.attempt_id),
        campaign_id          = coalesce(vc.campaign_id, excluded.campaign_id),
        campaign_lead_id     = coalesce(vc.campaign_lead_id, excluded.campaign_lead_id),
        lead_id              = coalesce(vc.lead_id, excluded.lead_id),
        call_no              = coalesce(vc.call_no, excluded.call_no),
        assistant_id         = coalesce(excluded.assistant_id, vc.assistant_id),
        assistant_name       = coalesce(excluded.assistant_name, vc.assistant_name),
        phone_number_id      = coalesce(excluded.phone_number_id, vc.phone_number_id),
        direction            = coalesce(excluded.direction, vc.direction),
        customer_phone       = coalesce(excluded.customer_phone, vc.customer_phone),
        customer_name        = coalesce(excluded.customer_name, vc.customer_name),
        status               = coalesce(excluded.status, vc.status),
        outcome_status       = coalesce(excluded.outcome_status, vc.outcome_status),
        ended_reason         = coalesce(excluded.ended_reason, vc.ended_reason),
        connected            = coalesce(excluded.connected, vc.connected),
        started_at           = coalesce(excluded.started_at, vc.started_at),
        ended_at             = coalesce(excluded.ended_at, vc.ended_at),
        duration_seconds     = coalesce(excluded.duration_seconds, vc.duration_seconds),
        cost_usd             = coalesce(excluded.cost_usd, vc.cost_usd),
        cost_breakdown       = coalesce(excluded.cost_breakdown, vc.cost_breakdown),
        transcript           = coalesce(excluded.transcript, vc.transcript),
        messages             = coalesce(excluded.messages, vc.messages),
        summary              = coalesce(excluded.summary, vc.summary),
        recording_url        = coalesce(excluded.recording_url, vc.recording_url),
        stereo_recording_url = coalesce(excluded.stereo_recording_url, vc.stereo_recording_url),
        sentiment            = coalesce(excluded.sentiment, vc.sentiment),
        lead_status          = coalesce(excluded.lead_status, vc.lead_status),
        call_outcome         = coalesce(excluded.call_outcome, vc.call_outcome),
        is_positive          = coalesce(excluded.is_positive, vc.is_positive),
        is_voicemail         = coalesce(excluded.is_voicemail, vc.is_voicemail),
        is_gatekeeper        = coalesce(excluded.is_gatekeeper, vc.is_gatekeeper),
        is_ai_screener       = coalesce(excluded.is_ai_screener, vc.is_ai_screener),
        note                 = coalesce(excluded.note, vc.note),
        appointment_time     = coalesce(excluded.appointment_time, vc.appointment_time),
        next_action          = coalesce(excluded.next_action, vc.next_action),
        interest_score       = coalesce(excluded.interest_score, vc.interest_score),
        analysis_status      = case when excluded.analysis_status = 'pending' then vc.analysis_status else excluded.analysis_status end,
        analysis_error       = coalesce(excluded.analysis_error, vc.analysis_error),
        analyzed_at          = coalesce(excluded.analyzed_at, vc.analyzed_at),
        raw                  = coalesce(excluded.raw, vc.raw);

    -- close the attempt + release its slot (once)
    if a.id is not null then
        v_was_open := a.status in ('dialing', 'ringing', 'in_progress');
        update public.voice_call_attempts set
            status        = coalesce(v_status, status),
            vapi_call_id  = coalesce(vapi_call_id, v_call_id),
            started_at    = coalesce(v_started, started_at),
            ended_at      = coalesce(v_ended, ended_at, now()),
            slot_released = true,
            sentiment     = coalesce(v_sent, sentiment),
            note          = coalesce(nullif(p ->> 'note', ''), note),
            outcome       = coalesce(nullif(p ->> 'call_outcome', ''), outcome, v_status)
         where id = a.id;
    end if;

    -- roll-ups on campaign_leads + CRM status + stop rules
    if v_cl is not null then
        v_crm := public.voice_crm_status(v_lstatus, v_sent);
        update public.campaign_leads cl set
            total_calls        = cl.total_calls + case when v_was_open then 1 else 0 end,
            connected_calls    = cl.connected_calls + case when v_was_open and v_status = 'completed' then 1 else 0 end,
            first_call_at      = coalesce(cl.first_call_at, v_started, v_ended, now()),
            first_connected_at = case when v_status = 'completed' then coalesce(cl.first_connected_at, v_started, now()) else cl.first_connected_at end,
            first_failed_at    = case when v_status in ('no_answer', 'busy', 'failed', 'voicemail') then coalesce(cl.first_failed_at, v_ended, now()) else cl.first_failed_at end,
            last_call_at       = case when v_was_open or cl.last_call_at is null then coalesce(v_started, v_ended, now()) else cl.last_call_at end,
            last_call_status   = coalesce(v_status, cl.last_call_status),
            last_sentiment     = coalesce(v_sent, cl.last_sentiment),
            voice_lead_status  = coalesce(v_lstatus, cl.voice_lead_status),
            -- only move the CRM status forward from 'lead'/'interested'; never overwrite manual outcomes
            crm_status = case
                when v_crm is null then cl.crm_status
                when cl.crm_status = 'lead' then v_crm
                when cl.crm_status = 'interested' and v_crm = 'meeting_booked' then v_crm
                else cl.crm_status end
         where cl.id = v_cl;

        if v_sent = 'dnd' and coalesce(vs.stop_on_dnd, true) then
            perform public.voice_stop_campaign_lead(v_cl, 'dnd'); v_stopped := 'dnd';
        elsif v_positive and coalesce(vs.stop_on_positive, true) then
            perform public.voice_stop_campaign_lead(v_cl, 'positive'); v_stopped := 'positive';
            if coalesce(vs.stop_email_on_positive, true) then
                update public.campaign_leads
                   set status = 'replied', replied_at = coalesce(replied_at, now())
                 where id = v_cl and status in ('pending', 'queued', 'sent');
            end if;
        end if;
    end if;

    return jsonb_build_object('call_id', v_call_id, 'workspace_id', v_ws, 'attempt_id', a.id,
                              'campaign_lead_id', v_cl, 'lead_id', v_lead, 'outcome_status', v_status,
                              'slot_released', v_was_open, 'stopped', v_stopped);
end;
$$;

-- In-flight calls for the live-call fetcher (with each workspace's Vapi key)
create or replace function public.voice_inflight_calls()
returns table (
    attempt_id uuid, workspace_id uuid, call_id text, status text, claimed_at timestamptz,
    age_seconds int, ring_timeout_seconds int, max_call_seconds int, vapi_api_key text
)
language sql stable security definer set search_path = public, pg_temp as $$
    select a.id, a.workspace_id, a.vapi_call_id, a.status, a.claimed_at,
           extract(epoch from now() - coalesce(a.started_at, a.claimed_at))::int,
           vs.ring_timeout_seconds, vs.max_call_seconds,
           public.voice_get_credential(a.workspace_id, 'vapi') ->> 'apiKey'
      from public.voice_call_attempts a
      join public.workspace_voice_settings vs on vs.workspace_id = a.workspace_id
     where a.status in ('ringing', 'in_progress') and a.vapi_call_id is not null;
$$;

create or replace function public.voice_mark_call_live(p_call_id text, p_vapi_status text) returns void
language sql security definer set search_path = public, pg_temp as $$
    update public.voice_call_attempts set status = 'in_progress'
     where vapi_call_id = p_call_id and status = 'ringing' and p_vapi_status in ('in-progress', 'forwarding');
    update public.voice_calls set status = p_vapi_status where call_id = p_call_id;
$$;

-- Safety net: requeue dials that never started; fail calls with no end report; release slots.
create or replace function public.voice_sweep_stale_calls()
returns table (attempt_id uuid, workspace_id uuid, call_id text, action text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
    return query
    with requeued as (
        update public.voice_call_attempts a
           set status = 'scheduled', claimed_at = null, note = 'auto-requeued (dial never started)'
         where a.status = 'dialing' and a.vapi_call_id is null
           and a.claimed_at < now() - interval '2 minutes' and a.attempts < 3
        returning a.id, a.workspace_id, a.vapi_call_id, 'requeued'::text
    ), dead as (
        update public.voice_call_attempts a
           set status = 'failed', slot_released = true, ended_at = now(), error = 'dial never started (3 tries)'
         where a.status = 'dialing' and a.vapi_call_id is null
           and a.claimed_at < now() - interval '2 minutes' and a.attempts >= 3
        returning a.id, a.workspace_id, a.vapi_call_id, 'failed'::text
    ), lost as (
        update public.voice_call_attempts a
           set status = 'failed', slot_released = true, ended_at = now(), error = 'no end-of-call report from Vapi'
          from public.workspace_voice_settings vs
         where vs.workspace_id = a.workspace_id and a.status in ('ringing', 'in_progress')
           and coalesce(a.started_at, a.claimed_at) < now() - make_interval(secs => vs.max_call_seconds + vs.stale_after_seconds)
        returning a.id, a.workspace_id, a.vapi_call_id, 'lost'::text
    )
    select * from requeued union all select * from dead union all select * from lost;
end;
$$;

-- =====================================================================================
-- VIEWS
-- =====================================================================================

-- Live counters per workspace
create or replace view public.voice_live_counters as
select vs.workspace_id, vs.max_concurrent, vs.daily_cap,
       (select count(*) from public.voice_call_attempts a
         where a.workspace_id = vs.workspace_id and a.status in ('dialing', 'ringing', 'in_progress') and not a.slot_released) as active_calls,
       (select count(*) from public.voice_call_attempts a
         where a.workspace_id = vs.workspace_id
           and a.claimed_at >= (date_trunc('day', now() at time zone coalesce(vs.timezone, 'UTC')) at time zone coalesce(vs.timezone, 'UTC'))) as dialed_today,
       (select count(*) from public.voice_call_attempts a
         where a.workspace_id = vs.workspace_id and a.status = 'scheduled' and a.scheduled_for <= now()) as due_now
  from public.workspace_voice_settings vs;

-- One row per campaign_lead with call_1 … call_10 columns
create or replace view public.campaign_lead_voice_timeline as
select
    cl.id as campaign_lead_id, cl.workspace_id, cl.campaign_id, cl.lead_id,
    l.first_name, l.last_name, l.company, l.email, l.phone,
    cl.status as email_status, cl.crm_status, cl.voice_lead_status, cl.last_sentiment,
    cl.first_call_at, cl.first_connected_at, cl.first_failed_at, cl.last_call_at, cl.last_call_status,
    cl.total_calls, cl.connected_calls, cl.voice_stopped_at, cl.voice_stop_reason,
    max(t.scheduled_for) filter (where t.call_no = 1) as call_1_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 1) as call_1_date,
    max(t.status) filter (where t.call_no = 1) as call_1_status,
    max(t.sentiment) filter (where t.call_no = 1) as call_1_sentiment,
    max(t.note) filter (where t.call_no = 1) as call_1_note,
    max(vc.call_id) filter (where t.call_no = 1) as call_1_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 1) as call_1_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 1) as call_1_recording_url,
    max(vc.transcript) filter (where t.call_no = 1) as call_1_transcript,
    max(vc.ended_reason) filter (where t.call_no = 1) as call_1_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 2) as call_2_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 2) as call_2_date,
    max(t.status) filter (where t.call_no = 2) as call_2_status,
    max(t.sentiment) filter (where t.call_no = 2) as call_2_sentiment,
    max(t.note) filter (where t.call_no = 2) as call_2_note,
    max(vc.call_id) filter (where t.call_no = 2) as call_2_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 2) as call_2_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 2) as call_2_recording_url,
    max(vc.transcript) filter (where t.call_no = 2) as call_2_transcript,
    max(vc.ended_reason) filter (where t.call_no = 2) as call_2_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 3) as call_3_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 3) as call_3_date,
    max(t.status) filter (where t.call_no = 3) as call_3_status,
    max(t.sentiment) filter (where t.call_no = 3) as call_3_sentiment,
    max(t.note) filter (where t.call_no = 3) as call_3_note,
    max(vc.call_id) filter (where t.call_no = 3) as call_3_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 3) as call_3_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 3) as call_3_recording_url,
    max(vc.transcript) filter (where t.call_no = 3) as call_3_transcript,
    max(vc.ended_reason) filter (where t.call_no = 3) as call_3_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 4) as call_4_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 4) as call_4_date,
    max(t.status) filter (where t.call_no = 4) as call_4_status,
    max(t.sentiment) filter (where t.call_no = 4) as call_4_sentiment,
    max(t.note) filter (where t.call_no = 4) as call_4_note,
    max(vc.call_id) filter (where t.call_no = 4) as call_4_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 4) as call_4_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 4) as call_4_recording_url,
    max(vc.transcript) filter (where t.call_no = 4) as call_4_transcript,
    max(vc.ended_reason) filter (where t.call_no = 4) as call_4_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 5) as call_5_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 5) as call_5_date,
    max(t.status) filter (where t.call_no = 5) as call_5_status,
    max(t.sentiment) filter (where t.call_no = 5) as call_5_sentiment,
    max(t.note) filter (where t.call_no = 5) as call_5_note,
    max(vc.call_id) filter (where t.call_no = 5) as call_5_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 5) as call_5_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 5) as call_5_recording_url,
    max(vc.transcript) filter (where t.call_no = 5) as call_5_transcript,
    max(vc.ended_reason) filter (where t.call_no = 5) as call_5_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 6) as call_6_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 6) as call_6_date,
    max(t.status) filter (where t.call_no = 6) as call_6_status,
    max(t.sentiment) filter (where t.call_no = 6) as call_6_sentiment,
    max(t.note) filter (where t.call_no = 6) as call_6_note,
    max(vc.call_id) filter (where t.call_no = 6) as call_6_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 6) as call_6_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 6) as call_6_recording_url,
    max(vc.transcript) filter (where t.call_no = 6) as call_6_transcript,
    max(vc.ended_reason) filter (where t.call_no = 6) as call_6_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 7) as call_7_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 7) as call_7_date,
    max(t.status) filter (where t.call_no = 7) as call_7_status,
    max(t.sentiment) filter (where t.call_no = 7) as call_7_sentiment,
    max(t.note) filter (where t.call_no = 7) as call_7_note,
    max(vc.call_id) filter (where t.call_no = 7) as call_7_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 7) as call_7_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 7) as call_7_recording_url,
    max(vc.transcript) filter (where t.call_no = 7) as call_7_transcript,
    max(vc.ended_reason) filter (where t.call_no = 7) as call_7_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 8) as call_8_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 8) as call_8_date,
    max(t.status) filter (where t.call_no = 8) as call_8_status,
    max(t.sentiment) filter (where t.call_no = 8) as call_8_sentiment,
    max(t.note) filter (where t.call_no = 8) as call_8_note,
    max(vc.call_id) filter (where t.call_no = 8) as call_8_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 8) as call_8_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 8) as call_8_recording_url,
    max(vc.transcript) filter (where t.call_no = 8) as call_8_transcript,
    max(vc.ended_reason) filter (where t.call_no = 8) as call_8_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 9) as call_9_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 9) as call_9_date,
    max(t.status) filter (where t.call_no = 9) as call_9_status,
    max(t.sentiment) filter (where t.call_no = 9) as call_9_sentiment,
    max(t.note) filter (where t.call_no = 9) as call_9_note,
    max(vc.call_id) filter (where t.call_no = 9) as call_9_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 9) as call_9_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 9) as call_9_recording_url,
    max(vc.transcript) filter (where t.call_no = 9) as call_9_transcript,
    max(vc.ended_reason) filter (where t.call_no = 9) as call_9_ended_reason,
    max(t.scheduled_for) filter (where t.call_no = 10) as call_10_scheduled_for,
    max(coalesce(t.started_at, t.claimed_at)) filter (where t.call_no = 10) as call_10_date,
    max(t.status) filter (where t.call_no = 10) as call_10_status,
    max(t.sentiment) filter (where t.call_no = 10) as call_10_sentiment,
    max(t.note) filter (where t.call_no = 10) as call_10_note,
    max(vc.call_id) filter (where t.call_no = 10) as call_10_call_id,
    max(vc.duration_seconds) filter (where t.call_no = 10) as call_10_duration_seconds,
    max(vc.recording_url) filter (where t.call_no = 10) as call_10_recording_url,
    max(vc.transcript) filter (where t.call_no = 10) as call_10_transcript,
    max(vc.ended_reason) filter (where t.call_no = 10) as call_10_ended_reason
from public.campaign_leads cl
join public.leads l on l.id = cl.lead_id
left join public.voice_call_attempts t on t.campaign_lead_id = cl.id
left join public.voice_calls vc on vc.call_id = t.vapi_call_id
group by cl.id, l.id;

-- Flat call list read by the app's Calls tab (/api/voice/analyses)
create or replace view public.voice_call_analyses as
select call_id, workspace_id, assistant_id, assistant_name, direction, customer_phone, customer_name,
       lead_id::text as lead_id, campaign_id, campaign_lead_id, call_no, started_at, ended_at, duration_seconds,
       ended_reason, cost_usd, transcript, summary, recording_url, outcome_status, is_voicemail, is_gatekeeper,
       is_ai_screener, call_outcome, lead_status, sentiment, is_positive, note, appointment_time, next_action,
       interest_score, analysis_status, analysis_error, analyzed_at
  from public.voice_calls;

-- =====================================================================================
-- SECURITY — new tables are service-role only (the app server + n8n use service_role)
-- =====================================================================================
alter table public.plan_limits              enable row level security;
alter table public.workspace_credentials    enable row level security;
alter table public.workspace_voice_settings enable row level security;
alter table public.campaign_call_steps      enable row level security;
alter table public.voice_call_attempts      enable row level security;
alter table public.voice_calls              enable row level security;
alter table public.voice_webhook_events     enable row level security;

alter view public.voice_live_counters           set (security_invoker = true);
alter view public.campaign_lead_voice_timeline  set (security_invoker = true);
alter view public.voice_call_analyses           set (security_invoker = true);

do $$
declare f text;
begin
    foreach f in array array[
        'public.voice_set_credential(uuid,text,jsonb,jsonb,text)',
        'public.voice_get_credential(uuid,text,text)',
        'public.voice_delete_credential(uuid,text,text)',
        'public.voice_verify_token(uuid,text)',
        'public.voice_get_runtime(uuid)',
        'public.voice_enroll_campaign_lead(uuid,date)',
        'public.voice_enroll_campaign(uuid)',
        'public.voice_stop_campaign_lead(uuid,text)',
        'public.voice_claim_due_calls(int)',
        'public.voice_mark_call_started(uuid,text,text,jsonb)',
        'public.voice_fail_dial(uuid,text,boolean)',
        'public.voice_complete_call(jsonb)',
        'public.voice_inflight_calls()',
        'public.voice_mark_call_live(text,text)',
        'public.voice_sweep_stale_calls()'
    ] loop
        execute format('revoke all on function %s from public, anon, authenticated', f);
        execute format('grant execute on function %s to service_role', f);
    end loop;
end;
$$;
