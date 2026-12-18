-- 068: Lead storage by plan.
-- Leads in a campaign or a lead list are kept. A lead that is in neither is kept for the
-- plan's retention period (counted from when it was added or last left a campaign), then the
-- cleanup job removes it after notifying the workspace. Leads with a CRM deal or task, any
-- email conversation or a call record are never removed by the job.
-- Safe to run more than once.

alter table public.leads
  add column if not exists left_campaign_at timestamptz;

comment on column public.leads.left_campaign_at is
  'When this lead was last removed from a campaign. Lead storage counts the retention period from here (or created_at).';

-- The cleanup checks crm_tasks by lead; it had no index on lead_id.
create index if not exists idx_crm_tasks_lead_id
  on public.crm_tasks (lead_id)
  where lead_id is not null;

-- Stamp left_campaign_at whenever campaign_leads rows are deleted (removed from a
-- campaign, or the campaign deleted). One UPDATE per statement, not per row.
create or replace function public.leads_mark_left_campaign()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.leads l
     set left_campaign_at = now()
    from (select distinct lead_id from old_rows where lead_id is not null) o
   where l.id = o.lead_id;
  return null;
end;
$$;

revoke all on function public.leads_mark_left_campaign() from public, anon, authenticated;

drop trigger if exists trg_campaign_leads_mark_left on public.campaign_leads;
create trigger trg_campaign_leads_mark_left
  after delete on public.campaign_leads
  referencing old table as old_rows
  for each statement
  execute function public.leads_mark_left_campaign();

-- Remove up to p_limit leads that are in no campaign, have no deal, task, conversation or
-- call, and have not been in a campaign since before p_stale_before. The checks and the
-- delete are one statement, so a lead added to a campaign meanwhile is never removed.
-- Returns how many were removed.
create or replace function public.lead_cleanup_delete(
  p_workspace_id uuid,
  p_stale_before timestamptz,
  p_limit integer default 500
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  removed integer;
begin
  with doomed as (
    select l.id
      from public.leads l
     where l.workspace_id = p_workspace_id
       and coalesce(l.left_campaign_at, l.created_at) < p_stale_before
       and not exists (select 1 from public.campaign_leads cl where cl.lead_id = l.id)
     and not exists (select 1 from public.lead_list_members lm where lm.lead_id = l.id)
       and not exists (select 1 from public.lead_list_members lm where lm.lead_id = l.id)
       and not exists (select 1 from public.crm_deals d where d.lead_id = l.id)
       and not exists (select 1 from public.crm_tasks t where t.lead_id = l.id)
       and not exists (select 1 from public.messages m where m.lead_id = l.id)
       and not exists (select 1 from public.voice_calls vc where vc.lead_id = l.id)
       and not exists (select 1 from public.voice_call_attempts va where va.lead_id = l.id)
     order by coalesce(l.left_campaign_at, l.created_at)
     limit greatest(1, least(coalesce(p_limit, 500), 2000))
       for update of l skip locked
  )
  delete from public.leads x
   using doomed
   where x.id = doomed.id
     and x.workspace_id = p_workspace_id;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- Count of removable leads before a cutoff and the oldest one's date, for notices and the banner.
create or replace function public.lead_cleanup_summary(
  p_workspace_id uuid,
  p_stale_before timestamptz
)
returns table (due bigint, oldest timestamptz)
language sql
stable
set search_path = public
as $$
  select count(*)::bigint, min(coalesce(l.left_campaign_at, l.created_at))
    from public.leads l
   where l.workspace_id = p_workspace_id
     and coalesce(l.left_campaign_at, l.created_at) < p_stale_before
     and not exists (select 1 from public.campaign_leads cl where cl.lead_id = l.id)
     and not exists (select 1 from public.lead_list_members lm where lm.lead_id = l.id)
     and not exists (select 1 from public.crm_deals d where d.lead_id = l.id)
     and not exists (select 1 from public.crm_tasks t where t.lead_id = l.id)
     and not exists (select 1 from public.messages m where m.lead_id = l.id)
     and not exists (select 1 from public.voice_calls vc where vc.lead_id = l.id)
     and not exists (select 1 from public.voice_call_attempts va where va.lead_id = l.id);
$$;

-- Only the server (service role) runs these.
revoke all on function public.lead_cleanup_delete(uuid, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.lead_cleanup_summary(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.lead_cleanup_delete(uuid, timestamptz, integer) to service_role;
grant execute on function public.lead_cleanup_summary(uuid, timestamptz) to service_role;
