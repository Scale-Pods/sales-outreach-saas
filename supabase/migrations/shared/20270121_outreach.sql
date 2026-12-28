-- Outreach: one lead list and one set of rules over one campaign per channel (email, WhatsApp).
-- Single-channel campaigns keep outreach_id empty and run as before. Run after 20270120_contact_events.sql.
-- Server only (service role). Safe to run more than once. Voice tables are not touched.

create table if not exists public.outreaches (
    id            uuid primary key default gen_random_uuid(),
    workspace_id  uuid not null references public.workspaces (id) on delete cascade,
    name          text not null,
    status        text not null default 'draft' check (status in ('draft', 'active', 'paused', 'completed')),
    channels      text[] not null,
    -- { daily_limit, whatsapp_if_email_unopened, start_day: { email, whatsapp } }
    rules         jsonb not null default '{}'::jsonb,
    created_by    uuid,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index if not exists outreaches_workspace_idx on public.outreaches (workspace_id, created_at desc);

create table if not exists public.outreach_leads (
    outreach_id   uuid not null references public.outreaches (id) on delete cascade,
    lead_id       uuid not null references public.leads (id) on delete cascade,
    workspace_id  uuid not null references public.workspaces (id) on delete cascade,
    paused        boolean not null default false,
    created_at    timestamptz not null default now(),
    primary key (outreach_id, lead_id)
);
create index if not exists outreach_leads_lead_idx on public.outreach_leads (lead_id);

alter table public.campaigns add column if not exists outreach_id uuid references public.outreaches (id) on delete set null;
create index if not exists campaigns_outreach_idx on public.campaigns (outreach_id) where outreach_id is not null;

alter table public.outreaches enable row level security;
alter table public.outreach_leads enable row level security;
revoke all on public.outreaches from anon, authenticated;
revoke all on public.outreach_leads from anon, authenticated;
grant all on public.outreaches to service_role;
grant all on public.outreach_leads to service_role;

notify pgrst, 'reload schema';
