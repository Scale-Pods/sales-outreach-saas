-- =====================================================================================
-- Migration 11 · Keep the Supabase recording link
--
-- n8n copies every call recording into the "voice-recordings" bucket (<workspace>/<call>.wav)
-- and writes the bucket link into voice_calls.recording_url. Vapi's own link is a private,
-- expiring Cloudflare link, so a later Vapi update (webhook / fetcher) must never replace
-- the bucket link again. This trigger keeps it. Every view that reads recording_url
-- (call logs, campaign leads, leads sheet columns) then shows the bucket link.
-- Run once in the Supabase SQL editor. Safe to run again.
-- =====================================================================================

create or replace function public.voice_keep_recording_link_trg() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if old.recording_url like '%/storage/v1/object/%'
       and new.recording_url is distinct from old.recording_url
       and coalesce(new.recording_url, '') not like '%/storage/v1/object/%' then
        new.recording_url := old.recording_url;
    end if;
    if old.recording_path is not null and new.recording_path is null then
        new.recording_path := old.recording_path;
        new.recording_archived_at := old.recording_archived_at;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_voice_calls_keep_recording on public.voice_calls;
create trigger trg_voice_calls_keep_recording before update on public.voice_calls
    for each row execute function public.voice_keep_recording_link_trg();

-- Calls copied before this migration: point recording_url at the bucket copy
update public.voice_calls
   set recording_url = 'https://jmnubeunijhfkjbfpnfa.supabase.co/storage/v1/object/public/voice-recordings/' || recording_path
 where recording_path is not null
   and coalesce(recording_url, '') not like '%/storage/v1/object/%';
