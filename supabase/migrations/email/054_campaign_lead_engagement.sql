-- 054: opened/clicked flags for a page of campaign leads.
-- The Leads list embedded every tracking event of every campaign lead
-- (campaign_leads -> email_tracking_events) only to work out two booleans,
-- so heavily-opened leads made each page download thousands of rows.
-- SECURITY INVOKER: RLS on email_tracking_events still applies.

create or replace function public.campaign_lead_engagement(p_campaign_lead_ids uuid[])
returns table (campaign_lead_id uuid, opened boolean, clicked boolean)
language sql
stable
security invoker
set search_path = public
as $$
  select
    e.campaign_lead_id,
    bool_or(e.event_type = 'open') as opened,
    bool_or(e.event_type = 'click') as clicked
  from public.email_tracking_events e
  where e.campaign_lead_id = any (p_campaign_lead_ids)
    and e.is_bot = false
    and e.event_type in ('open', 'click')
  group by e.campaign_lead_id;
$$;

revoke all on function public.campaign_lead_engagement(uuid[]) from public, anon;
grant execute on function public.campaign_lead_engagement(uuid[]) to authenticated, service_role;

create index if not exists email_tracking_events_cl_type_idx
  on public.email_tracking_events (campaign_lead_id, event_type)
  where is_bot = false;
