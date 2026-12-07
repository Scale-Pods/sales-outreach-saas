-- =====================================================================================
-- ScalePods voice — agents in the database, knowledge base, recordings, schedule fixes
-- Run AFTER 20261123_voice_call_analyses.sql and 20261125_voice_saas_ready.sql.
-- Safe to re-run.
--
--  1. voice_agents          every agent built in Agent studio (all steps autosaved here)
--  2. voice_kb_sources /    knowledge base per workspace + agent: crawled websites, FAQs,
--     voice_kb_chunks       pasted text and uploaded docs, full-text searchable
--     voice_kb_*() RPCs     used by the n8n "Knowledge base" workflow (crawl + live search)
--  3. recordings            private Storage bucket "voice-recordings" + voice_calls.recording_path
--  4. schedule              "Right away" first call (= the moment the lead is added),
--                           call N+1 waits for call N to finish + keeps the planned gap
--  5. per-agent settings    ring timeout + sentiment analysis settings per agent
--                           (voice_get_runtime merges them over the workspace settings)
--  6. voice_call_log        one row per call for the Call logs page
--
-- Multi-tenancy: every table has workspace_id; RLS is ON with no policies, so only the
-- service role (the app server + n8n) can read/write, and the app always filters by the
-- workspace in the signed-in user's session.
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. Agents
-- -------------------------------------------------------------------------------------
create table if not exists public.voice_agents (
    id                   uuid primary key default gen_random_uuid(),
    workspace_id         uuid not null references public.workspaces (id) on delete cascade,
    created_by           uuid references auth.users (id) on delete set null,
    name                 text not null default 'Untitled agent',
    status               text not null default 'draft' check (status in ('draft', 'live', 'paused')),
    step                 int  not null default 0,          -- last builder step the user reached
    config               jsonb not null default '{}'::jsonb, -- voice, prompt, first message, tools, behaviour
    analysis             jsonb not null default '{}'::jsonb, -- per-agent call analysis (prompt, labels, statuses, webhooks)
    variables            text[] not null default '{}',     -- {{variables}} used in the prompt / first message
    vapi_assistant_id    text,
    phone_number_id      text,                              -- Vapi phone-number id
    ring_timeout_seconds int  not null default 16 check (ring_timeout_seconds between 10 and 60),
    deployed_at          timestamptz,
    last_error           text,
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now()
);
create index if not exists idx_voice_agents_ws on public.voice_agents (workspace_id, updated_at desc);
create unique index if not exists uq_voice_agents_assistant on public.voice_agents (workspace_id, vapi_assistant_id) where vapi_assistant_id is not null;
drop trigger if exists trg_voice_agents_updated on public.voice_agents;
create trigger trg_voice_agents_updated before update on public.voice_agents
    for each row execute function public.voice_set_updated_at();

-- -------------------------------------------------------------------------------------
-- 2. Knowledge base
-- -------------------------------------------------------------------------------------
create table if not exists public.voice_kb_sources (
    id           uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces (id) on delete cascade,
    agent_id     uuid references public.voice_agents (id) on delete cascade,  -- null = whole workspace
    kind         text not null check (kind in ('website', 'file', 'faq', 'text')),
    title        text not null default '',
    url          text,
    max_pages    int  not null default 10 check (max_pages between 1 and 50),
    status       text not null default 'queued' check (status in ('queued', 'crawling', 'ready', 'error')),
    pages        int  not null default 0,
    chunks       int  not null default 0,
    chars        int  not null default 0,
    error        text,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now()
);
create index if not exists idx_voice_kb_sources_ws on public.voice_kb_sources (workspace_id, agent_id, created_at desc);
drop trigger if exists trg_voice_kb_sources_updated on public.voice_kb_sources;
create trigger trg_voice_kb_sources_updated before update on public.voice_kb_sources
    for each row execute function public.voice_set_updated_at();

create table if not exists public.voice_kb_chunks (
    id           bigserial primary key,
    workspace_id uuid not null references public.workspaces (id) on delete cascade,
    source_id    uuid not null references public.voice_kb_sources (id) on delete cascade,
    agent_id     uuid references public.voice_agents (id) on delete cascade,
    title        text,
    url          text,
    content      text not null,
    tsv          tsvector generated always as (to_tsvector('english', coalesce(title, '') || ' ' || content)) stored,
    created_at   timestamptz not null default now()
);
create index if not exists idx_voice_kb_chunks_tsv on public.voice_kb_chunks using gin (tsv);
create index if not exists idx_voice_kb_chunks_ws  on public.voice_kb_chunks (workspace_id, agent_id);
create index if not exists idx_voice_kb_chunks_src on public.voice_kb_chunks (source_id);

-- n8n crawl: claim a queued website source (returns null when it is not crawlable)
create or replace function public.voice_kb_crawl_start(p_source_id uuid) returns jsonb
language sql security definer set search_path = public, pg_temp as $$
    update public.voice_kb_sources
       set status = 'crawling', error = null
     where id = p_source_id and kind = 'website' and status in ('queued', 'error', 'ready')
    returning jsonb_build_object('source_id', id, 'workspace_id', workspace_id, 'agent_id', agent_id,
                                 'url', url, 'max_pages', max_pages);
$$;

-- Replace a source's chunks. p_chunks = [{title, url, content}, ...]
create or replace function public.voice_kb_ingest(p_source_id uuid, p_chunks jsonb, p_pages int default 0, p_error text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.voice_kb_sources%rowtype; v_n int; v_chars int;
begin
    select * into s from public.voice_kb_sources where id = p_source_id;
    if s.id is null then return jsonb_build_object('ok', false, 'error', 'source not found'); end if;
    delete from public.voice_kb_chunks where source_id = s.id;
    insert into public.voice_kb_chunks (workspace_id, source_id, agent_id, title, url, content)
    select s.workspace_id, s.id, s.agent_id, left(c->>'title', 300), left(c->>'url', 1000), left(c->>'content', 6000)
      from jsonb_array_elements(coalesce(p_chunks, '[]'::jsonb)) c
     where length(coalesce(c->>'content', '')) >= 20
     limit 2000;
    get diagnostics v_n = row_count;
    select coalesce(sum(length(content)), 0) into v_chars from public.voice_kb_chunks where source_id = s.id;
    update public.voice_kb_sources
       set status = case when v_n > 0 then 'ready' else 'error' end,
           error  = case when v_n > 0 then null else coalesce(p_error, 'No readable text found') end,
           pages  = greatest(coalesce(p_pages, 0), case when v_n > 0 and s.kind <> 'website' then 1 else 0 end),
           chunks = v_n, chars = v_chars
     where id = s.id;
    return jsonb_build_object('ok', v_n > 0, 'chunks', v_n, 'chars', v_chars);
end;
$$;

-- Live retrieval for the agent's "search_knowledge_base" tool (called by n8n during a call).
-- Token = the workspace webhook_token, so one workspace can never read another's knowledge.
create or replace function public.voice_kb_search(p_workspace_id uuid, p_agent_id uuid, p_token text, p_query text, p_limit int default 4)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_q tsquery; v_text text; v_hits int;
begin
    if not public.voice_verify_token(p_workspace_id, p_token) then
        return jsonb_build_object('ok', false, 'text', 'Knowledge base unavailable.');
    end if;
    begin
        v_q := replace(plainto_tsquery('english', coalesce(p_query, ''))::text, ' & ', ' | ')::tsquery;
    exception when others then v_q := null;
    end;
    if v_q is null or v_q::text = '' then
        return jsonb_build_object('ok', true, 'hits', 0, 'text', 'No question was given.');
    end if;
    with hits as (
        select c.title, c.url, c.content, ts_rank_cd(c.tsv, v_q) as rank
          from public.voice_kb_chunks c
         where c.workspace_id = p_workspace_id
           and (c.agent_id = p_agent_id or c.agent_id is null)
           and c.tsv @@ v_q
         order by rank desc
         limit greatest(1, least(coalesce(p_limit, 4), 8))
    )
    select count(*), string_agg(coalesce(nullif(title, ''), 'Info') || ': ' || left(content, 1200), E'\n---\n' order by rank desc)
      into v_hits, v_text
      from hits;
    return jsonb_build_object('ok', true, 'hits', v_hits,
        'text', coalesce(v_text, 'Nothing about that in the knowledge base. Say you will check with the team and follow up — do not guess.'));
end;
$$;

-- -------------------------------------------------------------------------------------
-- 3. Recordings: private bucket; files at <workspace_id>/<call_id>.wav
-- -------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('voice-recordings', 'voice-recordings', false)
on conflict (id) do nothing;

alter table public.voice_calls add column if not exists recording_path        text;
alter table public.voice_calls add column if not exists recording_archived_at timestamptz;

create or replace function public.voice_set_recording(p_call_id text, p_path text) returns void
language sql security definer set search_path = public, pg_temp as $$
    update public.voice_calls set recording_path = p_path, recording_archived_at = now() where call_id = p_call_id;
$$;

-- -------------------------------------------------------------------------------------
-- 4. Schedule: "Right away" + strict call order
-- -------------------------------------------------------------------------------------
alter table public.campaign_call_steps add column if not exists immediate boolean not null default false;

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
    v_today  date;
    v_day0   date;
    v_date   date;
    v_prev   date;
    v_prevo  int;
    v_i      int;
    v_n      int := 0;
    v_ins    int;
    v_at     timestamptz;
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
    v_today := (now() at time zone v_tz)::date;
    v_day0  := coalesce(p_start, greatest((cl.created_at at time zone v_tz)::date, v_today));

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

        -- "Right away": the first call is due the moment the lead is added (the scheduler
        -- still waits for calling hours / a preferred day if we are outside them).
        if s.immediate and v_date = v_today then
            v_at := now();
        elsif s.immediate then
            v_at := (v_date::timestamp + v_start::time) at time zone v_tz;
        else
            v_at := (v_date::timestamp + coalesce(s.send_time, v_start)::time) at time zone v_tz;
        end if;

        insert into public.voice_call_attempts (workspace_id, campaign_id, campaign_lead_id, lead_id, step_id, call_no, scheduled_for)
        values (cl.workspace_id, cl.campaign_id, cl.id, cl.lead_id, s.id, s.call_no, v_at)
        on conflict (campaign_lead_id, call_no) do nothing;
        get diagnostics v_ins = row_count;
        v_n := v_n + v_ins;

        v_prev  := v_date;
        v_prevo := s.day_offset;
    end loop;
    return v_n;
end;
$$;

-- Scheduler: same as 20261125 plus
--   * call N+1 only after call N has finished AND the planned gap between them has passed
--     since call N actually ended (so a late call_1 never makes call_2 fire seconds later)
--   * ring timeout comes from the agent (voice_agents) when set, else the workspace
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
               -- this lead is not on another call right now
               and not exists (select 1 from public.voice_call_attempts p
                                where p.lead_id = a.lead_id and p.status in ('dialing', 'ringing', 'in_progress'))
               -- every earlier call of this lead in this campaign has finished ...
               and not exists (select 1 from public.voice_call_attempts p
                                where p.campaign_lead_id = a.campaign_lead_id and p.call_no < a.call_no
                                  and p.status in ('scheduled', 'dialing', 'ringing', 'in_progress'))
               -- ... and the planned gap has passed since the previous call actually ended
               and not exists (select 1 from public.voice_call_attempts p
                                where p.campaign_lead_id = a.campaign_lead_id and p.call_no = a.call_no - 1
                                  and p.ended_at is not null
                                  and p.ended_at + least(greatest(a.scheduled_for - p.scheduled_for, interval '0'), interval '1 day') > now())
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
               coalesce(ag.ring_timeout_seconds, s.ring_timeout_seconds), s.max_call_seconds, v_key
          from upd u
          join public.leads l on l.id = u.lead_id
          join public.campaigns c on c.id = u.campaign_id
          left join public.campaign_call_steps st on st.id = u.step_id
          left join lateral (select va.ring_timeout_seconds from public.voice_agents va
                              where va.workspace_id = u.workspace_id
                                and va.vapi_assistant_id = coalesce(st.assistant_id, c.voice_assistant_id, s.default_assistant_id)
                              limit 1) ag on true;

        get diagnostics v_got = row_count;
        v_total := v_total + v_got;
    end loop;
end;
$$;

-- In-flight calls for the live-call fetcher (ring timeout per agent; age from when the call started)
create or replace function public.voice_inflight_calls()
returns table (
    attempt_id uuid, workspace_id uuid, call_id text, status text, claimed_at timestamptz,
    age_seconds int, ring_timeout_seconds int, max_call_seconds int, vapi_api_key text
)
language sql stable security definer set search_path = public, pg_temp as $$
    select a.id, a.workspace_id, a.vapi_call_id, a.status, a.claimed_at,
           extract(epoch from now() - coalesce(a.started_at, a.claimed_at))::int,
           coalesce(ag.ring_timeout_seconds, vs.ring_timeout_seconds), vs.max_call_seconds,
           public.voice_get_credential(a.workspace_id, 'vapi') ->> 'apiKey'
      from public.voice_call_attempts a
      join public.workspace_voice_settings vs on vs.workspace_id = a.workspace_id
      left join public.voice_calls vc on vc.call_id = a.vapi_call_id
      left join lateral (select va.ring_timeout_seconds from public.voice_agents va
                          where va.workspace_id = a.workspace_id and va.vapi_assistant_id = vc.assistant_id
                          limit 1) ag on true
     where a.status in ('ringing', 'in_progress') and a.vapi_call_id is not null;
$$;

-- -------------------------------------------------------------------------------------
-- 5. Per-agent analysis settings: merged over the workspace settings for the sentiment flow
-- -------------------------------------------------------------------------------------
drop function if exists public.voice_get_runtime(uuid);
create or replace function public.voice_get_runtime(p_workspace_id uuid, p_assistant_id text default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'workspace_id', w.id,
        'company',      coalesce(nullif(ag.config ->> 'businessName', ''), w.name),
        'plan_id',      w.plan_id,
        'agent_id',     ag.id,
        'agent_name',   coalesce(nullif(ag.config ->> 'personaName', ''), ag.name),
        'settings',     (to_jsonb(vs) - 'workspace_id' - 'webhook_token') || jsonb_strip_nulls(coalesce(ag.analysis, '{}'::jsonb)),
        'vapi',         public.voice_get_credential(w.id, 'vapi'),
        'twilio',       public.voice_get_credential(w.id, 'twilio'))
      from public.workspaces w
      left join public.workspace_voice_settings vs on vs.workspace_id = w.id
      left join lateral (select a.* from public.voice_agents a
                          where a.workspace_id = w.id and p_assistant_id is not null and a.vapi_assistant_id = p_assistant_id
                          limit 1) ag on true
     where w.id = p_workspace_id;
$$;

-- -------------------------------------------------------------------------------------
-- 6. Call log: one row per call (campaign calls + test calls) for the Call logs page
-- -------------------------------------------------------------------------------------
create or replace view public.voice_call_log as
select vc.call_id, vc.workspace_id, vc.campaign_id, c.name as campaign_name, vc.lead_id,
       coalesce(nullif(trim(concat_ws(' ', l.first_name, l.last_name)), ''), vc.customer_name) as lead_name,
       coalesce(vc.customer_phone, l.phone) as phone, l.company as lead_company, l.email as lead_email,
       vc.call_no, vc.source, vc.assistant_id, coalesce(ag.name, vc.assistant_name) as agent_name, ag.id as agent_id,
       vc.status, vc.outcome_status, a.status as attempt_status, a.outcome as attempt_outcome, vc.ended_reason,
       coalesce(vc.started_at, vc.created_at) as started_at, vc.ended_at, vc.duration_seconds, vc.cost_usd,
       vc.sentiment, vc.lead_status, vc.call_outcome, vc.is_positive, vc.is_voicemail, vc.interest_score,
       coalesce(vc.note, a.note) as note, vc.next_action, vc.appointment_time, vc.summary, vc.transcript,
       vc.recording_path, (vc.recording_url is not null or vc.recording_path is not null) as has_recording,
       vc.call_reply_track, vc.analysis_status, vc.created_at
  from public.voice_calls vc
  left join public.voice_call_attempts a on a.id = vc.attempt_id
  left join public.campaigns c          on c.id = vc.campaign_id
  left join public.leads l              on l.id = vc.lead_id
  left join lateral (select va.id, va.name from public.voice_agents va
                      where va.workspace_id = vc.workspace_id and va.vapi_assistant_id = vc.assistant_id limit 1) ag on true;

-- -------------------------------------------------------------------------------------
-- Security
-- -------------------------------------------------------------------------------------
alter table public.voice_agents     enable row level security;
alter table public.voice_kb_sources enable row level security;
alter table public.voice_kb_chunks  enable row level security;
alter view  public.voice_call_log   set (security_invoker = true);

do $$
declare f text;
begin
    foreach f in array array[
        'public.voice_kb_crawl_start(uuid)',
        'public.voice_kb_ingest(uuid,jsonb,int,text)',
        'public.voice_kb_search(uuid,uuid,text,text,int)',
        'public.voice_set_recording(text,text)',
        'public.voice_enroll_campaign_lead(uuid,date)',
        'public.voice_claim_due_calls(int)',
        'public.voice_inflight_calls()',
        'public.voice_get_runtime(uuid,text)'
    ] loop
        execute format('revoke all on function %s from public, anon, authenticated', f);
        execute format('grant execute on function %s to service_role', f);
    end loop;
end;
$$;
