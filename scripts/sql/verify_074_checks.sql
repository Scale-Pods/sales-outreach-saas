-- Checks for 074_database_speed.sql. No rows back means it is applied.
select 'rule reads the user per row: ' || tablename || ' / ' || policyname as problem
from pg_policies
where schemaname = 'public'
  and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)'
union all
select 'service-role rule still there: ' || tablename || ' / ' || policyname
from pg_policies
where schemaname = 'public'
  and (policyname like 'Service role manages %' or policyname = 'service_role_only_rate_limits')
  and coalesce(qual, '') like '%service_role%'
union all
select 'duplicate rule still there: ' || tablename || ' / ' || policyname
from pg_policies
where schemaname = 'public'
  and (tablename, policyname) in (
    ('custom_tracking_domains', 'Users can view workspace custom tracking domains'),
    ('tracking_links', 'Users can view workspace tracking links'),
    ('notification_recipients', 'Workspace members can view notification recipients'),
    ('domain_mx_cache', 'Authenticated users can write domain mx cache'),
    ('lead_gen_jobs', 'Workspace members manage lead_gen_jobs'),
    ('lead_gen_provider_runs', 'Workspace members manage lead_gen_provider_runs'))
union all
select 'missing read rule on ' || t
from unnest(array['lead_gen_jobs', 'lead_gen_provider_runs']) as t
where not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                  and policyname = 'Workspace members view ' || t)
union all
select 'unused index still there: ' || i
from unnest(array['public.idx_email_tracking_events_human', 'public.email_tracking_events_ws_campaign_type_idx',
                  'public.idx_analytics_events_user', 'public.idx_analytics_events_visitor',
                  'public.idx_global_blocklist_active_lookup', 'ops.idx_ops_send_attempts_status_created']) as i
where to_regclass(i) is not null;
