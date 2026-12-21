-- WhatsApp channel, step 1: connected numbers, their templates, and WhatsApp fields on channel_messages.
-- The sales app shares one Meta app with the other ScalePods tools; each number connected here points its
-- own webhook at the sales app. Server-only (service role), like channel_messages. Safe to run more than once.

create table if not exists public.whatsapp_connections (
    id                      uuid primary key default gen_random_uuid(),
    workspace_id            uuid not null references public.workspaces (id) on delete cascade,
    provider                text not null default 'meta_embedded' check (provider in ('meta_embedded', 'meta_manual')),
    status                  text not null default 'active' check (status in ('active', 'pending', 'expired', 'revoked', 'disconnected', 'error')),
    waba_id                 text not null,
    phone_number_id         text not null,
    business_id             text,
    display_phone_number    text,
    verified_name           text,
    access_token_encrypted  text,            -- AES-GCM via lib/email/crypto.ts, never sent to the browser
    register_pin_encrypted  text,
    webhook_url             text,            -- the number-level webhook address set at Meta
    quality_rating          text,
    messaging_limit_tier    text,
    payment                 jsonb not null default '{}',
    meta                    jsonb not null default '{}',
    last_error              text,
    connected_by            uuid,
    connected_at            timestamptz not null default now(),
    checked_at              timestamptz,
    updated_at              timestamptz not null default now()
);
-- one number belongs to one workspace
create unique index if not exists whatsapp_connections_phone_idx on public.whatsapp_connections (phone_number_id);
create index if not exists whatsapp_connections_ws_idx on public.whatsapp_connections (workspace_id, status);
alter table public.whatsapp_connections enable row level security;
revoke all on public.whatsapp_connections from anon, authenticated;
grant all on public.whatsapp_connections to service_role;

create table if not exists public.whatsapp_templates (
    id                uuid primary key default gen_random_uuid(),
    workspace_id      uuid not null references public.workspaces (id) on delete cascade,
    connection_id     uuid not null references public.whatsapp_connections (id) on delete cascade,
    name              text not null,
    language          text not null default 'en',
    category          text,
    status            text not null default 'MISSING',
    meta_template_id  text,
    rejected_reason   text,
    body_text         text,
    is_custom         boolean not null default false,
    synced_at         timestamptz not null default now(),
    created_at        timestamptz not null default now(),
    unique (connection_id, name, language)
);
create index if not exists whatsapp_templates_ws_idx on public.whatsapp_templates (workspace_id, status);
alter table public.whatsapp_templates enable row level security;
revoke all on public.whatsapp_templates from anon, authenticated;
grant all on public.whatsapp_templates to service_role;

-- channel_messages (shared table, built for email + WhatsApp): WhatsApp fields
alter table public.channel_messages
    add column if not exists connection_id    uuid references public.whatsapp_connections (id) on delete set null,
    add column if not exists campaign_lead_id uuid,
    add column if not exists message_type     text,
    add column if not exists reply_to_wamid   text,
    add column if not exists fallback_used    boolean not null default false;
-- last inbound message per contact: the 24-hour window check and thread loading
create index if not exists channel_messages_contact_idx
    on public.channel_messages (workspace_id, channel, contact, direction, sent_at desc);
