-- 053: per-campaign list metrics computed in the database.
-- The Campaigns list used to fetch every campaign_leads and email_tracking_events
-- row and count in Node. PostgREST caps responses (1,000 rows by default), so
-- workspaces past that size saw wrong lead counts and rates, and the page got
-- slower with every send. This function returns one row per campaign.
-- SECURITY INVOKER: the caller's RLS still applies, so a user only ever sees
-- campaigns of workspaces they belong to.

create or replace function public.campaign_list_metrics(
  p_workspace_id uuid,
  p_campaign_ids uuid[]
)
returns table (
  campaign_id uuid,
  total_leads bigint,
  completed_leads bigint,
  sent_count bigint,
  replied_count bigint,
  opportunities_count bigint,
  open_leads bigint,
  click_leads bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with leads as (
    select
      cl.campaign_id,
      count(*) as total_leads,
      count(*) filter (
        where cl.sent_at is not null
           or cl.status in ('sent', 'replied', 'bounced', 'completed')
           or cl.status = 'unsubscribed'
           or cl.unsubscribed_at is not null
      ) as completed_leads,
      count(*) filter (
        where cl.sent_at is not null
           or cl.status in ('sent', 'replied', 'bounced', 'completed')
      ) as sent_count,
      count(*) filter (where cl.status = 'replied' or cl.replied_at is not null) as replied_count,
      count(*) filter (
        where cl.crm_status in ('interested', 'meeting_booked', 'meeting_completed', 'won')
      ) as opportunities_count
    from public.campaign_leads cl
    where cl.workspace_id = p_workspace_id
      and cl.campaign_id = any (p_campaign_ids)
    group by cl.campaign_id
  ),
  events as (
    select
      e.campaign_id,
      count(distinct e.campaign_lead_id) filter (where e.event_type = 'open') as open_leads,
      count(distinct e.campaign_lead_id) filter (where e.event_type = 'click') as click_leads
    from public.email_tracking_events e
    where e.workspace_id = p_workspace_id
      and e.campaign_id = any (p_campaign_ids)
      and e.is_bot = false
      and e.campaign_lead_id is not null
      and e.event_type in ('open', 'click')
    group by e.campaign_id
  )
  select
    c.id as campaign_id,
    coalesce(l.total_leads, 0),
    coalesce(l.completed_leads, 0),
    coalesce(l.sent_count, 0),
    coalesce(l.replied_count, 0),
    coalesce(l.opportunities_count, 0),
    coalesce(ev.open_leads, 0),
    coalesce(ev.click_leads, 0)
  from unnest(p_campaign_ids) as c(id)
  left join leads l on l.campaign_id = c.id
  left join events ev on ev.campaign_id = c.id;
$$;

revoke all on function public.campaign_list_metrics(uuid, uuid[]) from public, anon;
grant execute on function public.campaign_list_metrics(uuid, uuid[]) to authenticated, service_role;

-- Supporting index for the events aggregate (campaign_leads already has
-- workspace/campaign indexes from earlier migrations).
create index if not exists email_tracking_events_ws_campaign_type_idx
  on public.email_tracking_events (workspace_id, campaign_id, event_type)
  where is_bot = false;
