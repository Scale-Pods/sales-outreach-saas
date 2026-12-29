-- Checks for 075_workspace_ids_own_user_only.sql. No rows back means it is applied.
select 'get_user_workspace_ids(uuid) still answers for any user' as problem
where not exists (
  select 1 from pg_proc
  where oid = 'public.get_user_workspace_ids(uuid)'::regprocedure
    and prosrc like '%auth.uid()%'
    and prosrc like '%anon%'
)
union all
select 'signed-in role lost EXECUTE on get_user_workspace_ids(uuid) (row rules need it)'
where not has_function_privilege('authenticated', 'public.get_user_workspace_ids(uuid)', 'EXECUTE')
union all
select 'get_user_workspace_ids(uuid) lost its fixed search_path'
where not exists (
  select 1 from pg_proc
  where oid = 'public.get_user_workspace_ids(uuid)'::regprocedure
    and proconfig is not null
    and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
);
