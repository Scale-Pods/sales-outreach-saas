-- 6) Support tickets, a visible log of every automation run, and the tenant's own AI key for call analysis.
-- Server-only tables (service role). Safe to run more than once.

-- Support tickets (setup guide "Get help", help chat, Help & support page). The developer team
-- is e-mailed by the n8n webhook and sees every ticket in Developer admin → Support.
create table if not exists public.support_tickets (
    id            uuid primary key default gen_random_uuid(),
    ticket_number bigint generated always as identity,
    workspace_id  uuid references public.workspaces (id) on delete cascade,
    user_id       uuid,
    user_email    text,
    subject       text not null check (char_length(subject) between 1 and 200),
    message       text not null check (char_length(message) between 1 and 8000),
    category      text not null default 'general',
    priority      text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
    status        text not null default 'open' check (status in ('open', 'in_progress', 'waiting', 'resolved')),
    source        text not null default 'help_page',   -- guide | chat | help_page
    page          text,
    context       jsonb not null default '{}',          -- setup state when it was sent (no secrets)
    replies       jsonb not null default '[]',          -- [{from, text, at}]
    emailed_at    timestamptz,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index if not exists support_tickets_ws_idx on public.support_tickets (workspace_id, created_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, created_at desc);
alter table public.support_tickets enable row level security;
revoke all on public.support_tickets from anon, authenticated;
grant all on public.support_tickets to service_role;

-- One row per automation run, written by the n8n workflows (scheduler: each call placed / failed;
-- sentiment: each call analysed, with the settings and AI model that were used).
create table if not exists public.voice_workflow_runs (
    id           bigint generated always as identity primary key,
    workspace_id uuid references public.workspaces (id) on delete cascade,
    workflow     text not null,          -- scheduler | sentiment | live_fetcher | kb
    event        text not null,          -- call_placed | dial_failed | analysed | skipped | alert_sent | error
    status       text not null default 'ok' check (status in ('ok', 'warning', 'error')),
    call_id      text,
    attempt_id   uuid,
    campaign_id  uuid,
    summary      text,
    details      jsonb not null default '{}',
    created_at   timestamptz not null default now()
);
create index if not exists voice_workflow_runs_ws_idx on public.voice_workflow_runs (workspace_id, created_at desc);
alter table public.voice_workflow_runs enable row level security;
revoke all on public.voice_workflow_runs from anon, authenticated;
grant all on public.voice_workflow_runs to service_role;

-- Runtime for the n8n workflows now also carries the tenant's own AI key (Anthropic or OpenAI,
-- saved in Agent studio → Setup → AI key), so call analysis runs on the customer's account.
create or replace function public.voice_get_runtime(p_workspace_id uuid, p_assistant_id text default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'workspace_id', w.id,
        'company',      coalesce(nullif(ag.config ->> 'businessName', ''), w.name),
        'plan_id',      w.plan_id,
        'agent_id',     ag.id,
        'agent_name',   coalesce(nullif(ag.config ->> 'personaName', ''), ag.name),
        'settings',     coalesce(to_jsonb(vs) - 'workspace_id' - 'webhook_token', '{}'::jsonb) || jsonb_strip_nulls(coalesce(ag.analysis, '{}'::jsonb)),
        'vapi',         public.voice_get_credential(w.id, 'vapi'),
        'twilio',       public.voice_get_credential(w.id, 'twilio'),
        'llm',          coalesce(
                            (select public.voice_get_credential(w.id, 'anthropic') || '{"provider":"anthropic"}'::jsonb
                              where public.voice_get_credential(w.id, 'anthropic') is not null),
                            (select public.voice_get_credential(w.id, 'openai') || '{"provider":"openai"}'::jsonb
                              where public.voice_get_credential(w.id, 'openai') is not null)))
      from public.workspaces w
      left join public.workspace_voice_settings vs on vs.workspace_id = w.id
      left join lateral (select a.* from public.voice_agents a
                          where a.workspace_id = w.id and p_assistant_id is not null and a.vapi_assistant_id = p_assistant_id
                          limit 1) ag on true
     where w.id = p_workspace_id;
$$;
revoke all on function public.voice_get_runtime(uuid, text) from public, anon, authenticated;
grant execute on function public.voice_get_runtime(uuid, text) to service_role;
