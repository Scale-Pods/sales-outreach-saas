-- One record of what a person did, on any channel: replied, opted out. Every sender asks it (with the
-- blocklist and the holds) before it sends, so a reply or an opt-out on one channel counts on the others.
-- One row per address (email or phone) the person is known by, so a second lead record for the same
-- person is matched too. Server only (service role). Safe to run more than once. Voice tables are not touched.

create table if not exists public.contact_events (
    id               uuid primary key default gen_random_uuid(),
    workspace_id     uuid not null references public.workspaces (id) on delete cascade,
    event_key        text not null,                 -- the same event is recorded once
    address          text not null,                 -- lower-case email or E.164 phone
    origin_address   text,                          -- the address that opted out: unblocking it lifts the event
    channel          text not null check (channel in ('email', 'whatsapp', 'voice')),
    kind             text not null check (kind in ('reply', 'opt_out')),
    lead_id          uuid references public.leads (id) on delete set null,
    campaign_id      uuid references public.campaigns (id) on delete set null,
    occurred_at      timestamptz not null default now(),
    created_at       timestamptz not null default now(),
    unique (workspace_id, event_key, address)
);
create index if not exists contact_events_address_idx on public.contact_events (workspace_id, address, kind, occurred_at desc);
alter table public.contact_events enable row level security;
revoke all on public.contact_events from anon, authenticated;
grant all on public.contact_events to service_role;

notify pgrst, 'reload schema';
