-- =====================================================================================
-- Migration 10 · Voicemail / gatekeeper / AI screener calls are NOT picked-up calls
--
--  * voice_calls.call_reply_track becomes nullable:
--        true  = real conversation (lead is never called again)
--        false = picked up but not long enough, or not finished / not analysed yet
--        null  = not a picked-up call (voicemail, gatekeeper, AI screener) → lead stays in the queue
--  * Which of the three count as "not picked up" is chosen per agent in the Agent studio
--    (voice_agents.analysis.not_picked_labels). Default: all three.
--  * The campaign "Connected" number no longer counts those calls.
-- Run once in the Supabase SQL editor. Safe to run again.
-- =====================================================================================

alter table public.voice_calls alter column call_reply_track drop not null;

create or replace function public.voice_reply_track_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    vs       public.workspace_voice_settings%rowtype;
    v_labels text[];
    v_raw    jsonb;
    v_np     boolean;   -- not a picked-up call
    v_real   boolean;   -- a real conversation
    v_new    boolean;
    v_prev   boolean;
begin
    if new.lead_id is null then return new; end if;
    -- an upsert that will hit ON CONFLICT is judged by the UPDATE pass on the merged row
    if tg_op = 'INSERT' and exists (select 1 from public.voice_calls where call_id = new.call_id) then
        return new;
    end if;
    select * into vs from public.workspace_voice_settings where workspace_id = new.workspace_id;

    -- the agent's choice (Agent studio → Call analysis → "Calls that don't count as picked up")
    if new.assistant_id is not null then
        select a.analysis -> 'not_picked_labels' into v_raw
          from public.voice_agents a
         where a.workspace_id = new.workspace_id and a.vapi_assistant_id = new.assistant_id
         limit 1;
    end if;
    if v_raw is not null and jsonb_typeof(v_raw) = 'array' then
        v_labels := array(select jsonb_array_elements_text(v_raw));
    else
        v_labels := array['voicemail', 'gatekeeper', 'ai_screener'];
    end if;

    v_np := (coalesce(new.is_voicemail, false)   and 'voicemail'   = any(v_labels))
         or (coalesce(new.is_gatekeeper, false)  and 'gatekeeper'  = any(v_labels))
         or (coalesce(new.is_ai_screener, false) and 'ai_screener' = any(v_labels))
         or coalesce(new.sentiment, '') = any(v_labels);

    v_real := not v_np
          and coalesce(new.outcome_status, '') = 'completed'
          and coalesce(new.duration_seconds, 0) > coalesce(vs.reply_track_seconds, 18)
          and coalesce(new.sentiment, '') <> 'no_answer';

    v_new  := case when v_np then null when v_real then true else false end;
    v_prev := case when tg_op = 'UPDATE' then coalesce(old.call_reply_track, false) else false end;
    new.call_reply_track := v_new;

    if v_new is true and not v_prev then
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
    elsif v_new is not true and v_prev then
        -- e.g. the AI later found it was a gatekeeper: undo the mark and put the calls back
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

-- Existing calls: re-judge voicemail / gatekeeper / AI screener calls with the new rule
update public.voice_calls
   set call_reply_track = call_reply_track
 where coalesce(is_voicemail, false) or coalesce(is_gatekeeper, false) or coalesce(is_ai_screener, false)
    or sentiment in ('voicemail', 'gatekeeper', 'ai_screener');

-- Campaign numbers: "Connected" = picked up by a person (not voicemail / gatekeeper / AI screener)
create or replace view public.voice_campaign_stats as
select c.id as campaign_id, c.workspace_id,
       (select count(*) from public.campaign_leads cl where cl.campaign_id = c.id) as leads,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'scheduled') as scheduled,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'scheduled' and a.scheduled_for <= now()) as due_now,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status in ('dialing', 'ringing', 'in_progress')) as live,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status in ('completed', 'no_answer', 'busy', 'voicemail', 'failed')) as dialed,
       (select count(*) from public.voice_call_attempts a
          left join public.voice_calls vc on vc.call_id = a.vapi_call_id
         where a.campaign_id = c.id and a.status = 'completed'
           and (vc.call_id is null or vc.call_reply_track is not null)) as connected,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'no_answer') as no_answer,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'voicemail') as voicemail,
       (select count(*) from public.voice_call_attempts a where a.campaign_id = c.id and a.status = 'failed') as failed,
       (select count(*) from public.campaign_leads cl where cl.campaign_id = c.id and cl.call_reply_track) as reply_tracked,
       (select count(*) from public.voice_calls vc where vc.campaign_id = c.id and vc.is_positive) as positive
  from public.campaigns c
 where c.voice_enabled;

alter view public.voice_campaign_stats set (security_invoker = true);
