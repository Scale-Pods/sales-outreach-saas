-- 070: Editable win chance per CRM stage.
-- Each workspace can set its own chance of closing for the open pipeline stages, used by
-- the weighted forecast. Empty means the defaults (Lead 10%, Interested 25%, Meeting Booked
-- 50%, Meeting Done 65%, Proposal Sent 80%). Won is always 100% and Lost 0%.
-- Safe to run more than once.

create or replace function public.crm_win_chances_valid(v jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select v is null or (
    pg_catalog.jsonb_typeof(v) = 'object'
    and not exists (
      select 1
        from pg_catalog.jsonb_each(v) e
       where e.key not in ('lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent')
          or pg_catalog.jsonb_typeof(e.value) <> 'number'
          or (e.value)::numeric < 0
          or (e.value)::numeric > 100
          or (e.value)::numeric <> pg_catalog.trunc((e.value)::numeric)
    )
  );
$$;

alter table public.workspaces
  add column if not exists crm_win_chances jsonb;

comment on column public.workspaces.crm_win_chances is
  'Win chance per open CRM stage as whole percents, e.g. {"lead":10,"proposal_sent":80}. Null means the defaults.';

alter table public.workspaces drop constraint if exists workspaces_crm_win_chances_valid;
alter table public.workspaces
  add constraint workspaces_crm_win_chances_valid
  check (public.crm_win_chances_valid(crm_win_chances));
