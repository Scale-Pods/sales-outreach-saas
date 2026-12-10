-- Support tickets: numbering per workspace (#1, #2, … for each customer), shared by every channel
-- (voice / help assistant tickets via lib/support/server.ts, and the email channel's support drawer).
--
--   ticket_number  → per-workspace number the customer sees (#1 is that workspace's first ticket)
--   global_number  → the old platform-wide counter, kept as a unique reference for the team (SP-123)
--
-- Safe to run more than once. Run it in the Supabase SQL editor after the 20261202 / email 041 migrations.

do $$
begin
    -- 1. keep the platform-wide identity column under a new name
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'support_tickets' and column_name = 'ticket_number' and is_identity = 'YES')
       and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'support_tickets' and column_name = 'global_number') then
        alter table public.support_tickets rename column ticket_number to global_number;
    end if;
end $$;

-- 2. the per-workspace number
alter table public.support_tickets add column if not exists ticket_number bigint;

-- 3. number existing tickets 1, 2, 3… per workspace, oldest first
with numbered as (
    select id, row_number() over (partition by workspace_id order by created_at, global_number) as n
    from public.support_tickets
)
update public.support_tickets t
set ticket_number = numbered.n
from numbered
where numbered.id = t.id and t.ticket_number is distinct from numbered.n;

-- 4. new tickets get the next number of their workspace. The advisory lock makes two tickets created
--    at the same moment in one workspace wait for each other, so numbers are never duplicated or skipped.
create or replace function public.support_ticket_assign_number() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.ticket_number is null then
        perform pg_advisory_xact_lock(hashtextextended('support_ticket:' || coalesce(new.workspace_id::text, 'none'), 0));
        select coalesce(max(ticket_number), 0) + 1 into new.ticket_number
        from public.support_tickets
        where workspace_id is not distinct from new.workspace_id;
    end if;
    return new;
end $$;

drop trigger if exists support_tickets_number on public.support_tickets;
create trigger support_tickets_number before insert on public.support_tickets
    for each row execute function public.support_ticket_assign_number();

alter table public.support_tickets alter column ticket_number set not null;
create unique index if not exists support_tickets_ws_number_uidx on public.support_tickets (workspace_id, ticket_number);
create unique index if not exists support_tickets_global_number_uidx on public.support_tickets (global_number);
