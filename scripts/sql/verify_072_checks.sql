-- No rows back means migration 072 is in place.
select 'missing column webhook_deliveries.' || c as problem
from unnest(array['event_id', 'attempt', 'next_retry_at', 'retry_state']) as c
where not exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'webhook_deliveries' and column_name = c)
union all
select 'missing check ' || c
from unnest(array['webhook_deliveries_attempt_range', 'webhook_deliveries_retry_state_check']) as c
where not exists (select 1 from pg_constraint where conname = c and conrelid = 'public.webhook_deliveries'::regclass)
union all
select 'missing index idx_webhook_deliveries_retry_due'
where to_regclass('public.idx_webhook_deliveries_retry_due') is null
union all
select 'old policy still lets every member write ' || tablename
from pg_policies
where schemaname = 'public'
  and policyname in ('webhook_deliveries_tenant_isolation', 'webhooks_tenant_isolation')
union all
select 'missing read policy on ' || t
from unnest(array['webhooks', 'webhook_deliveries']) as t
where not exists (select 1 from pg_policies
  where schemaname = 'public' and tablename = t and policyname = 'Workspace admins read ' || t and cmd = 'SELECT')
union all
select 'signed-in users or visitors can write ' || t
from unnest(array['webhooks', 'webhook_deliveries']) as t
where has_table_privilege('authenticated', 'public.' || t, 'insert')
   or has_table_privilege('authenticated', 'public.' || t, 'update')
   or has_table_privilege('authenticated', 'public.' || t, 'delete')
   or has_table_privilege('anon', 'public.' || t, 'select')
   or has_table_privilege('anon', 'public.' || t, 'insert')
union all
select 'the server can''t write ' || t
from unnest(array['webhooks', 'webhook_deliveries']) as t
where not (has_table_privilege('service_role', 'public.' || t, 'insert')
  and has_table_privilege('service_role', 'public.' || t, 'update'));
