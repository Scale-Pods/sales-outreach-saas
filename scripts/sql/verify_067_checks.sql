-- No rows back means migration 067 is in place.
select 'missing column slack_webhook_url' as problem
where not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'workspace_agents' and column_name = 'slack_webhook_url'
)
union all
select 'missing constraint workspace_agents_slack_webhook_encrypted_check'
where not exists (
  select 1 from pg_constraint
  where conname = 'workspace_agents_slack_webhook_encrypted_check'
    and conrelid = 'public.workspace_agents'::regclass
);
