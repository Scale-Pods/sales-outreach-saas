-- =====================================================================================
-- Voice providers: Dialnexa (India) and Maqsam (UAE) next to Vapi + Twilio.
--
-- The only database change: the call queue no longer requires a Vapi key, so workspaces
-- that call through Dialnexa are dialled too. Everything else is stored in existing tables
-- (workspace_settings "voice.profile", workspace_credentials "dialnexa" / "maqsam").
--
-- Run once in the Supabase SQL editor, after the earlier voice migrations. Safe to run again.
-- =====================================================================================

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
        -- Dialnexa workspaces have no Vapi key: the app reads their Dialnexa key itself
        continue when v_key is null and (public.voice_get_credential(s.workspace_id, 'dialnexa') ->> 'apiKey') is null;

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

revoke all on function public.voice_claim_due_calls(int) from public, anon, authenticated;
grant execute on function public.voice_claim_due_calls(int) to service_role;
