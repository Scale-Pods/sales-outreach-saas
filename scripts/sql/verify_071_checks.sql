-- No rows back means migration 071 is in place.
select 'missing table workspace_api_keys' as problem
where to_regclass('public.workspace_api_keys') is null
union all
select 'row level security is off on workspace_api_keys'
where to_regclass('public.workspace_api_keys') is not null
  and not exists (select 1 from pg_class where oid = to_regclass('public.workspace_api_keys') and relrowsecurity)
union all
select 'signed-in users or visitors can read or write workspace_api_keys'
where to_regclass('public.workspace_api_keys') is not null
  and (has_table_privilege('authenticated', 'public.workspace_api_keys', 'select,insert,update,delete')
    or has_table_privilege('anon', 'public.workspace_api_keys', 'select,insert,update,delete'))
union all
select 'a policy opens workspace_api_keys to browsers'
where exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'workspace_api_keys')
union all
select 'missing unique index idx_workspace_api_keys_hash'
where to_regclass('public.idx_workspace_api_keys_hash') is null
union all
select 'missing index idx_workspace_api_keys_workspace'
where to_regclass('public.idx_workspace_api_keys_workspace') is null
union all
select 'missing check ' || c
from unnest(array[
  'workspace_api_keys_name_length',
  'workspace_api_keys_prefix_format',
  'workspace_api_keys_hash_format',
  'workspace_api_keys_scopes_valid'
]) as c
where to_regclass('public.workspace_api_keys') is not null
  and not exists (select 1 from pg_constraint
    where conname = c and conrelid = to_regclass('public.workspace_api_keys'))
union all
select 'the server can''t read or write workspace_api_keys'
where to_regclass('public.workspace_api_keys') is not null
  and not (has_table_privilege('service_role', 'public.workspace_api_keys', 'select')
    and has_table_privilege('service_role', 'public.workspace_api_keys', 'insert')
    and has_table_privilege('service_role', 'public.workspace_api_keys', 'update'));
