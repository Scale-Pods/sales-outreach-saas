-- No rows back means migration 070 is in place.
select 'missing column workspaces.crm_win_chances' as problem
where not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'workspaces' and column_name = 'crm_win_chances'
)
union all
select 'missing function crm_win_chances_valid'
where to_regprocedure('public.crm_win_chances_valid(jsonb)') is null
union all
select 'missing check workspaces_crm_win_chances_valid'
where not exists (
  select 1 from pg_constraint
  where conname = 'workspaces_crm_win_chances_valid' and conrelid = 'public.workspaces'::regclass
);
