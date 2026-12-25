-- 082: email reply reminders, CC/BCC record, new-leads-per-day cap, automatic A/B winner and
-- inbox placement tests. Safe to run more than once. The app works without it: these features
-- stay off (and say so) until it has run.

begin;

-- Follow-up reminders on a Unibox conversation.
alter table public.unibox_thread_states add column if not exists remind_at timestamptz;
alter table public.unibox_thread_states add column if not exists remind_note text;
alter table public.unibox_thread_states add column if not exists remind_set_at timestamptz;
alter table public.unibox_thread_states add column if not exists remind_set_by uuid;
create index if not exists idx_unibox_thread_states_remind
  on public.unibox_thread_states (workspace_id, remind_at)
  where remind_at is not null;

-- Who else got a hand-written reply, and which files went with it.
alter table public.messages add column if not exists cc_emails text;
alter table public.messages add column if not exists bcc_emails text;
alter table public.messages add column if not exists attachment_names text;

-- Campaign controls. Null / false = as before.
alter table public.campaigns add column if not exists new_leads_per_day integer;
alter table public.campaigns drop constraint if exists campaigns_new_leads_per_day_check;
alter table public.campaigns add constraint campaigns_new_leads_per_day_check
  check (new_leads_per_day is null or new_leads_per_day > 0);
alter table public.campaigns add column if not exists ab_auto_winner boolean not null default false;

-- Inbox placement tests: one row per test, one entry in results per test inbox.
create table if not exists public.email_placement_tests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  sender_account_id uuid references public.email_accounts(id) on delete set null,
  sender_email text not null,
  subject text not null,
  results jsonb not null default '[]'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_email_placement_tests_ws
  on public.email_placement_tests (workspace_id, created_at desc);

-- Only the server (service role) reads and writes these; the API checks workspace membership.
alter table public.email_placement_tests enable row level security;
revoke all on public.email_placement_tests from anon, authenticated;
grant all on public.email_placement_tests to service_role;

commit;
