-- WhatsApp sequences on the shared campaign tables, so one campaign model can later cover every channel.
-- Adds a channel to campaigns and campaign_steps (existing rows stay 'email'), and the WhatsApp fields a
-- step needs: an approved template, its language and the values for its {{1}}…{{n}} placeholders.
-- The email engine only picks up campaigns whose channel is 'email'. Voice tables are not touched.
-- Safe to run more than once.

alter table public.campaigns add column if not exists channel text not null default 'email';
alter table public.campaigns drop constraint if exists campaigns_channel_check;
alter table public.campaigns add constraint campaigns_channel_check check (channel in ('email', 'whatsapp'));

alter table public.campaign_steps add column if not exists channel text not null default 'email';
alter table public.campaign_steps drop constraint if exists campaign_steps_channel_check;
alter table public.campaign_steps add constraint campaign_steps_channel_check check (channel in ('email', 'whatsapp'));
alter table public.campaign_steps add column if not exists whatsapp_template text;
alter table public.campaign_steps add column if not exists whatsapp_language text;
alter table public.campaign_steps add column if not exists whatsapp_params jsonb not null default '[]'::jsonb;

create index if not exists campaigns_channel_status_idx on public.campaigns (channel, status);
-- due WhatsApp sends: the dispatcher asks for one campaign's leads whose next send time has come
create index if not exists campaign_leads_due_idx on public.campaign_leads (campaign_id, next_send_at) where next_send_at is not null;
