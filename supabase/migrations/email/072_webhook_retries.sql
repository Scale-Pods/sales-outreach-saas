-- 072: Webhook retries that survive failures, and webhooks managed by owners and admins only.
-- A failed delivery that may work later (no answer, timeout, 408, 425, 429 or 5xx) gets a
-- next_retry_at. The cron tick sends it again with the same body and event id, up to 6
-- attempts over about 9 hours, so a restart or deploy no longer loses it.
-- Writes to webhooks and webhook_deliveries now go through the server only: before this,
-- any workspace member could read webhook secrets, change a webhook's address, or add
-- delivery rows directly. Owners and admins still read both through their session.
-- Safe to run more than once.

alter table public.webhook_deliveries
  add column if not exists event_id uuid,
  add column if not exists attempt smallint not null default 1,
  add column if not exists next_retry_at timestamptz,
  add column if not exists retry_state text;

alter table public.webhook_deliveries drop constraint if exists webhook_deliveries_attempt_range;
alter table public.webhook_deliveries
  add constraint webhook_deliveries_attempt_range check (attempt between 1 and 20);

alter table public.webhook_deliveries drop constraint if exists webhook_deliveries_retry_state_check;
alter table public.webhook_deliveries
  add constraint webhook_deliveries_retry_state_check
  check (retry_state is null or retry_state in ('scheduled', 'retrying', 'retried', 'gave_up'));

-- The tick picks up due retries, oldest first.
create index if not exists idx_webhook_deliveries_retry_due
  on public.webhook_deliveries (next_retry_at)
  where next_retry_at is not null;

-- Owners and admins of the workspace may read; nobody writes from a browser.
drop policy if exists webhook_deliveries_tenant_isolation on public.webhook_deliveries;
drop policy if exists "Workspace admins read webhook_deliveries" on public.webhook_deliveries;
create policy "Workspace admins read webhook_deliveries"
  on public.webhook_deliveries
  for select
  to authenticated
  using (
    exists (
      select 1 from public.workspaces w
      where w.id = webhook_deliveries.workspace_id and w.owner_id = (select auth.uid())
    )
    or exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = webhook_deliveries.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner', 'admin')
    )
  );

drop policy if exists webhooks_tenant_isolation on public.webhooks;
drop policy if exists "Workspace admins read webhooks" on public.webhooks;
create policy "Workspace admins read webhooks"
  on public.webhooks
  for select
  to authenticated
  using (
    exists (
      select 1 from public.workspaces w
      where w.id = webhooks.workspace_id and w.owner_id = (select auth.uid())
    )
    or exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = webhooks.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner', 'admin')
    )
  );

revoke all on public.webhook_deliveries from anon;
revoke insert, update, delete, truncate on public.webhook_deliveries from authenticated;
grant select on public.webhook_deliveries to authenticated;
grant select, insert, update, delete on public.webhook_deliveries to service_role;

revoke all on public.webhooks from anon;
revoke insert, update, delete, truncate on public.webhooks from authenticated;
grant select on public.webhooks to authenticated;
grant select, insert, update, delete on public.webhooks to service_role;
