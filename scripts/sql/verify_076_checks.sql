-- Checks for 076_credit_rollover_on_plan_change.sql. No rows back means it is applied.
select 'workspace_ai_credits is missing rollover_balance or rollover_expires_at' as problem
where (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'workspace_ai_credits'
         and column_name in ('rollover_balance', 'rollover_expires_at')) <> 2
union all
select 'trigger that spends carried credits first is missing'
where not exists (
  select 1 from pg_trigger
  where tgrelid = 'public.workspace_ai_credits'::regclass
    and tgname = 'trg_workspace_ai_credits_rollover' and not tgisinternal
)
union all
select 'set_workspace_ai_allowance(uuid, numeric, text, text) is missing'
where to_regprocedure('public.set_workspace_ai_allowance(uuid, numeric, text, text)') is null
union all
select 'the old 3-argument set_workspace_ai_allowance is still there'
where to_regprocedure('public.set_workspace_ai_allowance(uuid, numeric, text)') is not null
union all
select 'reset_due_workspace_ai_credits() does not remove expired carried credits'
where not exists (
  select 1 from pg_proc
  where oid = 'public.reset_due_workspace_ai_credits()'::regprocedure
    and prosrc like '%rollover_expired%'
)
union all
select 'public or signed-in callers can run set_workspace_ai_allowance'
where to_regprocedure('public.set_workspace_ai_allowance(uuid, numeric, text, text)') is not null
  and (has_function_privilege('anon', 'public.set_workspace_ai_allowance(uuid, numeric, text, text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.set_workspace_ai_allowance(uuid, numeric, text, text)', 'EXECUTE'));
