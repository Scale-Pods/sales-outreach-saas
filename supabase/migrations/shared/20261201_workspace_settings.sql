-- 5) Everything a workspace saves lives in Supabase — nothing in the browser.
--    * workspace_settings : every app setting (email, WhatsApp, voice, team, billing UI, support tickets…),
--                           one JSON value per key per workspace.
--    * workspace_credentials : now accepts every integration in the app (SMTP, OpenAI, Meta WhatsApp…),
--                              not only Vapi/Twilio. Secrets stay in Supabase Vault (voice_set_credential).
-- Server-only (service role). Safe to run more than once.

create table if not exists public.workspace_settings (
    workspace_id uuid not null references public.workspaces (id) on delete cascade,
    key          text not null check (key ~ '^[a-z0-9_.-]{1,64}$'),
    value        jsonb not null default '{}',
    updated_by   uuid,
    updated_at   timestamptz not null default now(),
    primary key (workspace_id, key)
);

alter table public.workspace_settings enable row level security;
revoke all on public.workspace_settings from anon, authenticated;
grant all on public.workspace_settings to service_role;

-- every provider id the app's integration catalogue uses (lowercase id), plus a free-form label per account
alter table public.workspace_credentials drop constraint if exists workspace_credentials_provider_check;
alter table public.workspace_credentials add constraint workspace_credentials_provider_check check (provider ~ '^[a-z0-9_]{2,40}$');

-- Every workspace needs a voice settings row: the scheduler only dials workspaces that have one,
-- and voice_get_runtime merges it with the agent's analysis. Workspaces created by the signup
-- trigger never got one — backfill, and create it automatically from now on.
insert into public.workspace_voice_settings (workspace_id)
select w.id from public.workspaces w
on conflict (workspace_id) do nothing;

create or replace function public.trg_workspace_voice_settings_default() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    insert into public.workspace_voice_settings (workspace_id) values (new.id) on conflict (workspace_id) do nothing;
    return new;
end;
$$;
drop trigger if exists trg_workspaces_voice_settings on public.workspaces;
create trigger trg_workspaces_voice_settings after insert on public.workspaces
    for each row execute function public.trg_workspace_voice_settings_default();

-- Settings sent to the n8n workflows: workspace defaults + the agent's own analysis
-- (lead stages, prompt, positive labels, alert e-mails). coalesce so a missing row never
-- turns the whole object into null.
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
        'twilio',       public.voice_get_credential(w.id, 'twilio'))
      from public.workspaces w
      left join public.workspace_voice_settings vs on vs.workspace_id = w.id
      left join lateral (select a.* from public.voice_agents a
                          where a.workspace_id = w.id and p_assistant_id is not null and a.vapi_assistant_id = p_assistant_id
                          limit 1) ag on true
     where w.id = p_workspace_id;
$$;
revoke all on function public.voice_get_runtime(uuid, text) from public, anon, authenticated;
grant execute on function public.voice_get_runtime(uuid, text) to service_role;
