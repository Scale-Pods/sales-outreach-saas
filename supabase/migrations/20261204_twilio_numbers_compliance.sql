-- 8) Twilio phone numbers + regulatory compliance, saved per workspace in Supabase.
-- Twilio stays the source of truth (numbers and bundles live in the tenant's Twilio account); these
-- tables keep a copy so every purchase, bundle, its review status and the uploaded documents are
-- visible in Supabase and in Developer admin. Server-only (service role). Safe to run more than once.

create table if not exists public.twilio_phone_numbers (
    id             uuid primary key default gen_random_uuid(),
    workspace_id   uuid not null references public.workspaces (id) on delete cascade,
    twilio_sid     text not null,                 -- PN…
    phone_number   text not null,                 -- E.164
    friendly_name  text,
    country        text,
    number_type    text,                          -- Local | Mobile | TollFree
    address_sid    text,
    bundle_sid     text,
    vapi_phone_id  text,                          -- set when the number is connected to Vapi
    purchased_via  text not null default 'existing' check (purchased_via in ('scalepods', 'existing')),
    status         text not null default 'active' check (status in ('active', 'released')),
    purchased_at   timestamptz,
    last_seen_at   timestamptz not null default now(),
    created_at     timestamptz not null default now(),
    unique (workspace_id, twilio_sid)
);
create index if not exists twilio_phone_numbers_ws_idx on public.twilio_phone_numbers (workspace_id, status);

create table if not exists public.twilio_compliance_bundles (
    id              uuid primary key default gen_random_uuid(),
    workspace_id    uuid not null references public.workspaces (id) on delete cascade,
    bundle_sid      text not null,                -- BU…
    friendly_name   text,
    country         text,
    number_type     text,
    end_user_type   text,                         -- business | individual
    regulation_sid  text,
    status          text,                         -- draft | pending-review | in-review | twilio-approved | twilio-rejected | provisionally-approved
    failure_reason  text,
    email           text,
    end_user_sid    text,
    address_sid     text,
    end_user        jsonb not null default '{}',  -- the details entered (business name, etc.)
    address         jsonb,                        -- the address entered
    documents       jsonb not null default '[]',  -- [{type, name, twilio_sid, storage_path, file_name}]
    problems        jsonb not null default '[]',  -- last evaluation problems
    created_via     text not null default 'existing' check (created_via in ('scalepods', 'existing')),
    submitted_at    timestamptz,
    valid_until     timestamptz,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (workspace_id, bundle_sid)
);
create index if not exists twilio_compliance_bundles_ws_idx on public.twilio_compliance_bundles (workspace_id, status);

alter table public.twilio_phone_numbers enable row level security;
alter table public.twilio_compliance_bundles enable row level security;
revoke all on public.twilio_phone_numbers, public.twilio_compliance_bundles from anon, authenticated;
grant all on public.twilio_phone_numbers, public.twilio_compliance_bundles to service_role;

-- Copies of the uploaded compliance documents: private bucket, files at <workspace_id>/<bundle_sid>/<file>
insert into storage.buckets (id, name, public)
values ('compliance-docs', 'compliance-docs', false)
on conflict (id) do nothing;
