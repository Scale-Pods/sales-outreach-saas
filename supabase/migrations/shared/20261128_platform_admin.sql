-- =====================================================================================
-- ScalePods — developer admin console helpers
-- Run AFTER 20261127_voice_agents_kb.sql. Safe to re-run.
--
-- platform_delete_workspace(uuid): permanently deletes a workspace and every row that
-- belongs to it (all public tables with a workspace_id column, in whatever order the
-- foreign keys allow) plus its Vault secrets. Used by Admin → Workspaces → Delete.
-- Only the service role (the app server, after the developer-admin check) can call it.
-- =====================================================================================

create or replace function public.platform_delete_workspace(p_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    t        record;
    v_pass   int := 0;
    v_left   int;
    v_n      int;
    v_done   jsonb := '{}'::jsonb;
    v_err    text;
    v_blocked text[];
begin
    if not exists (select 1 from public.workspaces where id = p_workspace_id) then
        return jsonb_build_object('ok', false, 'error', 'Workspace not found');
    end if;

    -- API keys stored for the workspace (Vault)
    delete from vault.secrets
     where id in (select secret_id from public.workspace_credentials where workspace_id = p_workspace_id);

    -- Delete children first; repeat while a foreign key still blocks a table.
    loop
        v_pass := v_pass + 1;
        v_left := 0;
        v_blocked := '{}';
        for t in
            select c.table_name
              from information_schema.columns c
              join information_schema.tables tb
                on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
             where c.table_schema = 'public' and c.column_name = 'workspace_id' and c.table_name <> 'workspaces'
        loop
            begin
                execute format('delete from public.%I where workspace_id = $1', t.table_name) using p_workspace_id;
                get diagnostics v_n = row_count;
                if v_n > 0 then
                    v_done := v_done || jsonb_build_object(t.table_name, coalesce((v_done ->> t.table_name)::int, 0) + v_n);
                end if;
            exception when foreign_key_violation then
                v_left := v_left + 1;
                v_blocked := v_blocked || t.table_name::text;
            end;
        end loop;
        exit when v_left = 0 or v_pass >= 8;
    end loop;

    begin
        delete from public.workspaces where id = p_workspace_id;
    exception when others then
        get stacked diagnostics v_err = message_text;
        raise exception 'Could not delete the workspace: % (still blocked: %)', v_err, array_to_string(v_blocked, ', ');
    end;
    return jsonb_build_object('ok', true, 'deleted', v_done, 'passes', v_pass);
end;
$$;

revoke all on function public.platform_delete_workspace(uuid) from public, anon, authenticated;
grant execute on function public.platform_delete_workspace(uuid) to service_role;
