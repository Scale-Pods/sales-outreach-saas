-- 9) The live-call fetcher also follows test calls ("Call me" in the builder) and manual calls.
-- Until now these were only completed by Vapi's end-of-call webhook; if Vapi didn't deliver it,
-- the call stayed "queued" with no analysis (seen on 2026-12-02). Campaign calls are unchanged.
-- Safe to run more than once.

create or replace function public.voice_inflight_calls()
returns table (
    attempt_id uuid, workspace_id uuid, call_id text, status text, claimed_at timestamptz,
    age_seconds int, ring_timeout_seconds int, max_call_seconds int, vapi_api_key text
)
language sql stable security definer set search_path = public, pg_temp as $$
    -- campaign calls (as before)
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
     where a.status in ('ringing', 'in_progress') and a.vapi_call_id is not null
    union all
    -- test / manual calls not finished yet (last 6 hours), no attempt row
    select null::uuid, vc.workspace_id, vc.call_id,
           case when vc.status in ('in-progress', 'forwarding') then 'in_progress' else 'ringing' end,
           vc.created_at,
           extract(epoch from now() - vc.created_at)::int,
           coalesce(ag.ring_timeout_seconds, vs.ring_timeout_seconds), vs.max_call_seconds,
           public.voice_get_credential(vc.workspace_id, 'vapi') ->> 'apiKey'
      from public.voice_calls vc
      join public.workspace_voice_settings vs on vs.workspace_id = vc.workspace_id
      left join lateral (select va.ring_timeout_seconds from public.voice_agents va
                          where va.workspace_id = vc.workspace_id and va.vapi_assistant_id = vc.assistant_id
                          limit 1) ag on true
     where vc.attempt_id is null
       and vc.source in ('test', 'manual')
       and coalesce(vc.status, 'queued') not in ('ended')
       and vc.created_at > now() - interval '6 hours';
$$;

revoke all on function public.voice_inflight_calls() from public, anon, authenticated;
grant execute on function public.voice_inflight_calls() to service_role;
