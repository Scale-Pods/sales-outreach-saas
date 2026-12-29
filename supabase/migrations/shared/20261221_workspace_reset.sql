-- =====================================================================================
-- platform_reset_workspace(uuid): a workspace starts again from nothing.
--
-- Deletes every row of the workspace (agents, campaigns, leads, calls, knowledge base, email
-- accounts and sequences, settings, saved API keys in the Vault ...) but keeps what must outlive
-- a reset: the workspace itself, its members and invites, its plan and billing records, credit
-- balances, support tickets and audit logs.
--
-- Called by the server only (service role). Run once in the Supabase SQL editor. Safe to run again.
-- =====================================================================================

create or replace function public.platform_reset_workspace(p_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    t         record;
    v_pass    int := 0;
    v_left    int;
    v_n       int;
    v_done    jsonb := '{}'::jsonb;
    v_blocked text[];
    v_keep    text[] := array[
        'workspace_members', 'workspace_invites',
        'workspace_subscriptions', 'workspace_invoices', 'workspace_billing_profiles', 'workspace_credit_wallets',
        'workspace_quotas', 'workspace_ai_credits', 'credit_transactions', 'ai_credit_ledger', 'razorpay_webhook_events',
        'support_tickets', 'support_messages', 'audit_logs', 'workspace_audit_logs', 'cookie_consent_log', 'privacy_requests', 'ai_usage_log'
    ];
begin
    if not exists (select 1 from public.workspaces where id = p_workspace_id) then
        return jsonb_build_object('ok', false, 'error', 'Workspace not found');
    end if;

    -- API keys stored for the workspace (Vault)
    delete from vault.secrets
     where id in (select secret_id from public.workspace_credentials where workspace_id = p_workspace_id);

    -- Children first; repeat while a foreign key still blocks a table.
    loop
        v_pass := v_pass + 1;
        v_left := 0;
        v_blocked := '{}';
        for t in
            select c.table_name
              from information_schema.columns c
              join information_schema.tables tb
                on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
             where c.table_schema = 'public' and c.column_name = 'workspace_id'
               and c.table_name <> 'workspaces' and not (c.table_name = any (v_keep))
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

    if v_left > 0 then
        raise exception 'Could not erase everything (still blocked: %)', array_to_string(v_blocked, ', ');
    end if;
    return jsonb_build_object('ok', true, 'deleted', v_done, 'passes', v_pass);
end;
$$;
revoke all on function public.platform_reset_workspace(uuid) from public, anon, authenticated;
grant execute on function public.platform_reset_workspace(uuid) to service_role;
