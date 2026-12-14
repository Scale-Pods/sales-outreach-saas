-- =====================================================================================
-- EMAIL 049 · Sync reliability, exponential backoff, and reply catch-up backlog guard
--
-- Additive-only migration. Safe to run idempotently.
-- =====================================================================================

alter table public.email_accounts
  add column if not exists last_sync_error text,
  add column if not exists sync_failure_count integer not null default 0,
  add column if not exists sync_backoff_until timestamptz;

create index if not exists idx_email_accounts_fair_sync
  on public.email_accounts (is_active, status, last_synced_at asc nulls first);

alter table public.workspace_agents
  add column if not exists max_reply_age_hours integer not null default 24;

alter table public.messages
  add column if not exists ai_triage_status text,
  add column if not exists ai_triage_reason text;
