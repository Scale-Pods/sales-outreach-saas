-- WhatsApp failure handling and human handoff. Run after 20261222_campaign_channel.sql. Safe to run more than once.
-- The new columns and the holds table are channel-neutral so email can use them later; voice is not touched.

-- 1. why an enrolment failed, and how many automatic retries it has had
alter table public.campaign_leads add column if not exists retry_count int not null default 0;
alter table public.campaign_leads add column if not exists failure_code int;
alter table public.campaign_leads add column if not exists failure_category text;
create index if not exists campaign_leads_failed_idx on public.campaign_leads (campaign_id, failure_category) where status = 'failed';

-- 2. what we learned about a lead's WhatsApp number from Meta's answers
--    (Meta's Cloud API has no supported "is this number on WhatsApp" check; error 131026 is the signal)
alter table public.leads add column if not exists whatsapp_status text;
alter table public.leads drop constraint if exists leads_whatsapp_status_check;
alter table public.leads add constraint leads_whatsapp_status_check
    check (whatsapp_status is null or whatsapp_status in ('reachable', 'not_on_whatsapp', 'marketing_opt_out', 'invalid'));
alter table public.leads add column if not exists whatsapp_status_at timestamptz;

-- 3. a person took over a conversation: outreach to that contact pauses until a date, or for good
create table if not exists public.contact_holds (
    id           uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces (id) on delete cascade,
    channel      text not null check (channel in ('whatsapp', 'email', 'all')),
    contact      text not null,                 -- E.164 phone or e-mail address
    lead_id      uuid references public.leads (id) on delete set null,
    until        timestamptz,                   -- null = blocked until a person lifts it
    reason       text,
    created_by   uuid,
    created_at   timestamptz not null default now(),
    released_at  timestamptz,
    unique (workspace_id, channel, contact)
);
create index if not exists contact_holds_active_idx on public.contact_holds (workspace_id, channel, contact) where released_at is null;
alter table public.contact_holds enable row level security;
revoke all on public.contact_holds from anon, authenticated;
grant all on public.contact_holds to service_role;
