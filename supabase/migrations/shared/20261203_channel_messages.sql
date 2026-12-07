-- 7) Email + WhatsApp channels: one table for every message sent or received, per workspace.
-- The Email and WhatsApp pages read it (no demo data); the n8n workflows for those channels will
-- write to it when the channels go live. Server-only (service role). Safe to run more than once.

create table if not exists public.channel_messages (
    id                  uuid primary key default gen_random_uuid(),
    workspace_id        uuid not null references public.workspaces (id) on delete cascade,
    channel             text not null check (channel in ('email', 'whatsapp')),
    direction           text not null check (direction in ('outbound', 'inbound')),
    status              text not null default 'sent'
                        check (status in ('queued', 'sent', 'delivered', 'opened', 'read', 'replied', 'bounced', 'failed', 'unsubscribed', 'received')),
    lead_id             uuid,
    campaign_id         uuid,
    contact             text,            -- e-mail address or phone number of the lead
    contact_name        text,
    sender              text,            -- mailbox / WhatsApp number it went from
    subject             text,
    body                text,
    thread_id           text,
    provider_message_id text,
    error               text,
    meta                jsonb not null default '{}',
    sent_at             timestamptz not null default now(),
    created_at          timestamptz not null default now()
);
create index if not exists channel_messages_ws_idx on public.channel_messages (workspace_id, channel, sent_at desc);
create index if not exists channel_messages_thread_idx on public.channel_messages (workspace_id, channel, thread_id);
create unique index if not exists channel_messages_provider_idx on public.channel_messages (workspace_id, channel, provider_message_id) where provider_message_id is not null;
alter table public.channel_messages enable row level security;
revoke all on public.channel_messages from anon, authenticated;
grant all on public.channel_messages to service_role;
