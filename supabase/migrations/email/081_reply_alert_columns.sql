-- 081: columns the reply alerts need, missing on databases set up before 048 got them.
-- Safe to run more than once. The app works without it; with it, a failed alert is tracked and
-- retried properly, and an alert recipient that was removed stays removed.

begin;

-- Alerts that were never sent and are more than a day old stay unsent.
update public.notification_deliveries
set status = 'ambiguous', next_attempt_at = null, last_error = 'Not sent: this alert is more than a day old'
where status = 'queued' and created_at < now() - interval '1 day';

alter table public.notification_deliveries
  add column if not exists updated_at timestamptz not null default now();

-- 'sending' marks an alert that is going out right now.
alter table public.notification_deliveries drop constraint if exists notification_deliveries_status_check;
alter table public.notification_deliveries add constraint notification_deliveries_status_check
  check (status in ('queued', 'sending', 'sent', 'failed', 'skipped', 'throttled', 'ambiguous'));

-- Set once a workspace manages its alert recipients itself.
alter table public.workspaces add column if not exists migrated_to_recipients_at timestamptz;
update public.workspaces w
set migrated_to_recipients_at = now()
where w.migrated_to_recipients_at is null
  and exists (select 1 from public.notification_recipients r where r.workspace_id = w.id);

commit;
