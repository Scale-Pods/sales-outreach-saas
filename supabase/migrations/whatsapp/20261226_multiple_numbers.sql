-- Several WhatsApp numbers per workspace: one is the default, and a campaign can pick its number.
-- Numbers stay isolated per workspace: phone_number_id is already unique across all workspaces
-- (whatsapp_connections_phone_idx), so a number belongs to exactly one customer.
-- Safe to run more than once.
alter table public.whatsapp_connections add column if not exists is_default boolean not null default false;

-- at most one default per workspace
create unique index if not exists whatsapp_connections_one_default_idx
    on public.whatsapp_connections (workspace_id) where is_default;

-- the current live number of each workspace becomes its default (newest first)
update public.whatsapp_connections c
set is_default = true
where c.status = 'active'
  and not exists (select 1 from public.whatsapp_connections d where d.workspace_id = c.workspace_id and d.is_default)
  and c.id = (
      select x.id from public.whatsapp_connections x
      where x.workspace_id = c.workspace_id and x.status = 'active'
      order by x.connected_at desc
      limit 1
  );

-- the number a WhatsApp campaign sends from (null = the workspace's default number)
alter table public.campaigns add column if not exists whatsapp_connection_id uuid
    references public.whatsapp_connections (id) on delete set null;
create index if not exists campaigns_whatsapp_connection_idx on public.campaigns (whatsapp_connection_id) where whatsapp_connection_id is not null;
