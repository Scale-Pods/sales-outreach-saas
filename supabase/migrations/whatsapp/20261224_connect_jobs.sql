-- Connecting a WhatsApp number runs on the server as a job, so a refresh or closed tab after Meta's
-- popup doesn't stop or restart it; the settings page reads the job's progress. Safe to run more than once.
-- The sign-up code itself is never stored: it is used once, in memory, by the job.
create table if not exists public.whatsapp_connect_jobs (
    id               uuid primary key default gen_random_uuid(),
    workspace_id     uuid not null references public.workspaces (id) on delete cascade,
    user_id          uuid,
    status           text not null default 'running' check (status in ('running', 'done', 'failed')),
    step             text,
    phone_number_id  text,
    waba_id          text,
    connection_id    uuid references public.whatsapp_connections (id) on delete set null,
    error            text,
    warnings         jsonb not null default '[]'::jsonb,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
create index if not exists whatsapp_connect_jobs_ws_idx on public.whatsapp_connect_jobs (workspace_id, created_at desc);
alter table public.whatsapp_connect_jobs enable row level security;
revoke all on public.whatsapp_connect_jobs from anon, authenticated;
grant all on public.whatsapp_connect_jobs to service_role;
