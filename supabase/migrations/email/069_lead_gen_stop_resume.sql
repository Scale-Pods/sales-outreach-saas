-- 069: Stop and resume paid Lead Discovery searches.
-- A paid search saves the leads it has found, and what it has charged for, after each step.
-- A stopped or interrupted search keeps every lead that was paid for and can carry on later
-- without charging for the same reveal twice. Only the server writes this table; workspace
-- members can read it. Safe to run more than once.

create table if not exists public.lead_gen_job_progress (
  job_id uuid primary key references public.lead_gen_jobs(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid,
  client_ref uuid,
  state text not null default 'running' check (state in ('running', 'stopped', 'done')),
  stop_requested_at timestamptz,
  results jsonb not null default '[]'::jsonb,
  charged jsonb not null default '{}'::jsonb,
  charge_seq integer not null default 0,
  providers_done jsonb not null default '[]'::jsonb,
  enrich_done jsonb not null default '[]'::jsonb,
  search jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lead_gen_job_progress_results_size check (pg_column_size(results) <= 2000000)
);

comment on table public.lead_gen_job_progress is
  'Saved progress of paid Lead Discovery searches, so they can be stopped and resumed. Written by the server only.';

-- The browser's reference for a running search, used to ask it to stop.
create unique index if not exists idx_lead_gen_job_progress_client_ref
  on public.lead_gen_job_progress (workspace_id, client_ref)
  where client_ref is not null;

-- "Your last search was stopped": newest stopped or running searches per user.
create index if not exists idx_lead_gen_job_progress_user_recent
  on public.lead_gen_job_progress (workspace_id, created_by, updated_at desc)
  where state in ('running', 'stopped');

alter table public.lead_gen_job_progress enable row level security;

-- Members read their workspace's rows. No insert, update or delete policy: only the
-- service role (which skips RLS) writes, so a browser can't alter what was charged.
drop policy if exists "Workspace members read lead_gen_job_progress" on public.lead_gen_job_progress;
create policy "Workspace members read lead_gen_job_progress"
  on public.lead_gen_job_progress
  for select
  to authenticated
  using (
    exists (
      select 1 from public.workspaces w
      where w.id = lead_gen_job_progress.workspace_id
        and (
          w.owner_id = (select auth.uid())
          or exists (
            select 1 from public.workspace_members wm
            where wm.workspace_id = w.id and wm.user_id = (select auth.uid())
          )
        )
    )
  );

revoke all on public.lead_gen_job_progress from anon;
revoke insert, update, delete, truncate on public.lead_gen_job_progress from authenticated;
grant select on public.lead_gen_job_progress to authenticated;
grant select, insert, update, delete on public.lead_gen_job_progress to service_role;

-- Jobs can now end as 'stopped'.
alter table public.lead_gen_jobs drop constraint if exists lead_gen_jobs_status_check;
alter table public.lead_gen_jobs
  add constraint lead_gen_jobs_status_check
  check (status in ('running', 'completed', 'partial', 'failed', 'stopped'));
