-- 075: get_user_workspace_ids(uuid) only answers for the caller.
--
-- Before: anyone with the public or signed-in key could call
-- /rest/v1/rpc/get_user_workspace_ids with ANY user's id and get that user's
-- workspace ids back (the function runs with owner rights and skips the
-- membership rules).
--
-- After: for the public and signed-in roles it only returns rows when the id
-- passed is the caller's own (auth.uid()). Every rule and function in the
-- database already passes auth.uid(), so nothing that works today changes.
-- The server key, cron jobs and other internal callers (no public or
-- signed-in role in the request) still get any user's workspaces.
--
-- Grants stay as they are: row rules call this function as the signed-in
-- user, so removing EXECUTE would break them.

create or replace function public.get_user_workspace_ids(user_uuid uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select wm.workspace_id
  from public.workspace_members wm
  where wm.user_id = user_uuid
    and (
      coalesce((select auth.role()), '') not in ('anon', 'authenticated')
      or user_uuid = (select auth.uid())
    );
$$;

comment on function public.get_user_workspace_ids(uuid) is
  'Workspace ids for a user. Public and signed-in callers only get their own (075).';
