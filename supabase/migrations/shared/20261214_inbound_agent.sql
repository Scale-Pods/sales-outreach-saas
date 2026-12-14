-- A campaign can have a second agent that answers calls coming in to its number, with its own hours.
alter table public.campaigns add column if not exists voice_inbound_assistant_id text;
alter table public.campaigns add column if not exists voice_inbound_hours jsonb;
-- one number can only be answered one way
create unique index if not exists idx_campaigns_inbound_number
    on public.campaigns (workspace_id, voice_phone_number_id)
    where voice_inbound_assistant_id is not null;
