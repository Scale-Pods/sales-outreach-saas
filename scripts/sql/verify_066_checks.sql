-- 066 check: returns one row per problem; no rows = applied correctly.
with want(col) as (
  values ('tone_preset'), ('reply_length'), ('clarification_guidance'),
         ('handover_guidance'), ('business_days_only'), ('business_timezone')
)
select 'missing column ' || w.col as problem
from want w
where not exists (
  select 1 from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'workspace_agents' and c.column_name = w.col
)
union all
select 'missing constraint ' || k.name
from (values ('workspace_agents_tone_preset_check'),
             ('workspace_agents_reply_length_check'),
             ('workspace_agents_guidance_length_check')) as k(name)
where not exists (
  select 1 from pg_constraint p
  where p.conrelid = 'public.workspace_agents'::regclass and p.conname = k.name and p.convalidated
)
union all
select 'agent ' || id || ' has unexpected defaults'
from public.workspace_agents
where tone_preset is null or reply_length is null or business_days_only is null;
