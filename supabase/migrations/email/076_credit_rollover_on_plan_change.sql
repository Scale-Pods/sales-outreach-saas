-- 076: carry leftover credits over when a workspace changes plan.
--
-- Rule (ScalePods, 18 Dec): the customer already paid for the month, so when the
-- plan changes (an upgrade right away, a downgrade at the end of the billing
-- cycle) the credits left in the one shared pool (AI, lead finding, email checks)
-- are carried over for one month, on top of the new plan's full monthly credits.
-- Carried credits are spent first. Whatever is left of them after that month is
-- removed at the next monthly refresh.
--
-- Changes:
--   1. workspace_ai_credits gets rollover_balance and rollover_expires_at.
--   2. A trigger takes spending out of rollover_balance first, so the existing
--      charge, reserve and settle functions stay as they are.
--   3. set_workspace_ai_allowance(uuid, numeric, text, text): on a plan change it
--      carries the balance over and adds the new plan's monthly credits once per
--      plan and billing cycle (p_cycle_key, the subscription's current period
--      start). The same plan again in the same cycle (for example after a failed
--      payment is retried) only sets the allowance.
--   4. reset_due_workspace_ai_credits(): removes carried credits that have
--      expired, then refills as before.
--
-- Safe to run more than once.

-- 1. Columns
alter table public.workspace_ai_credits
  add column if not exists rollover_balance numeric(12,2) not null default 0,
  add column if not exists rollover_expires_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.workspace_ai_credits'::regclass
      and conname = 'workspace_ai_credits_rollover_nonneg'
  ) then
    alter table public.workspace_ai_credits
      add constraint workspace_ai_credits_rollover_nonneg check (rollover_balance >= 0);
  end if;
end $$;

comment on column public.workspace_ai_credits.rollover_balance is
  'Part of balance carried over from the previous plan. Spent first, removed at rollover_expires_at (076).';
comment on column public.workspace_ai_credits.rollover_expires_at is
  'When the carried-over credits run out (076).';

-- 2. Spend carried-over credits first
create or replace function public.workspace_ai_credits_spend_rollover_first()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- A plain spend (balance goes down, rollover not set by the caller) comes out of the rollover first.
  if new.rollover_balance is not distinct from old.rollover_balance
     and old.rollover_balance > 0
     and new.balance < old.balance then
    new.rollover_balance := greatest(old.rollover_balance - (old.balance - new.balance), 0);
  end if;

  if new.rollover_balance > new.balance then
    new.rollover_balance := greatest(new.balance, 0);
  end if;

  if new.rollover_balance <= 0 then
    new.rollover_balance := 0;
    new.rollover_expires_at := null;
  end if;

  return new;
end;
$$;

revoke all on function public.workspace_ai_credits_spend_rollover_first() from public, anon, authenticated;

drop trigger if exists trg_workspace_ai_credits_rollover on public.workspace_ai_credits;
create trigger trg_workspace_ai_credits_rollover
  before update of balance, rollover_balance on public.workspace_ai_credits
  for each row execute function public.workspace_ai_credits_spend_rollover_first();

-- 3. Plan change: carry the balance over and add the new plan's credits
drop function if exists public.set_workspace_ai_allowance(uuid, numeric, text);

create or replace function public.set_workspace_ai_allowance(
  p_workspace_id uuid,
  p_allowance numeric,
  p_plan_key text,
  p_cycle_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_allow numeric(12,2);
  v_row public.workspace_ai_credits;
  v_plan text;
  v_cycle text;
  v_key text;
  v_ledger_id uuid;
  v_forfeit numeric(12,2);
  v_carry numeric(12,2);
  v_until timestamptz;
begin
  v_allow := round(greatest(coalesce(p_allowance, 0), 0)::numeric, 2);
  v_plan := coalesce(nullif(left(p_plan_key, 32), ''), 'unknown');
  perform public.ensure_workspace_ai_credits(p_workspace_id, v_allow);

  select * into v_row
  from public.workspace_ai_credits
  where workspace_id = p_workspace_id
  for update;

  if v_row.monthly_allowance = v_allow then
    update public.workspace_ai_credits
    set plan_tier = coalesce(nullif(left(p_plan_key, 32), ''), plan_tier), updated_at = now()
    where workspace_id = p_workspace_id
      and plan_tier is distinct from coalesce(nullif(left(p_plan_key, 32), ''), plan_tier);
    return jsonb_build_object('ok', true, 'changed', false, 'monthly_allowance', v_allow, 'balance', v_row.balance);
  end if;

  -- Carried credits from an earlier change that have already run out are not carried again.
  if v_row.rollover_balance > 0 and v_row.rollover_expires_at is not null and v_row.rollover_expires_at <= now() then
    v_forfeit := least(v_row.rollover_balance, greatest(v_row.balance - v_row.reserved, 0));
    update public.workspace_ai_credits
    set balance = balance - v_forfeit, rollover_balance = 0, rollover_expires_at = null, updated_at = now()
    where workspace_id = p_workspace_id;
    if v_forfeit > 0 then
      insert into public.ai_credit_ledger (
        workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, feature, settled_at
      ) values (
        p_workspace_id,
        'rollover_expired:' || to_char(v_row.rollover_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'adjustment', 'settled', 0.00, -v_forfeit, 'rollover_expired', now()
      )
      on conflict (workspace_id, idempotency_key) do nothing;
    end if;
    select * into v_row from public.workspace_ai_credits where workspace_id = p_workspace_id;
  end if;

  v_cycle := coalesce(nullif(left(p_cycle_key, 64), ''), to_char(now() at time zone 'UTC', 'YYYY-MM-DD'));
  v_key := 'plan_change:' || v_plan || ':' || v_allow::text || ':' || v_cycle;

  insert into public.ai_credit_ledger (
    workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, feature, settled_at
  ) values (
    p_workspace_id, v_key, 'adjustment', 'settled', 0.00, v_allow, 'plan_change', now()
  )
  on conflict (workspace_id, idempotency_key) do nothing
  returning id into v_ledger_id;

  if v_ledger_id is null then
    -- This plan's credits were already added in this billing cycle: only set the allowance.
    update public.workspace_ai_credits
    set monthly_allowance = v_allow,
        plan_tier = coalesce(nullif(left(p_plan_key, 32), ''), plan_tier),
        updated_at = now()
    where workspace_id = p_workspace_id;
    select * into v_row from public.workspace_ai_credits where workspace_id = p_workspace_id;
    return jsonb_build_object('ok', true, 'changed', true, 'monthly_allowance', v_allow, 'added', 0,
                              'carried_over', 0, 'balance', v_row.balance);
  end if;

  v_carry := greatest(v_row.balance, 0);
  v_until := now() + interval '1 month';

  update public.workspace_ai_credits
  set monthly_allowance = v_allow,
      plan_tier = coalesce(nullif(left(p_plan_key, 32), ''), plan_tier),
      balance = v_carry + v_allow,
      rollover_balance = v_carry,
      rollover_expires_at = case when v_carry > 0 then v_until else null end,
      next_monthly_reset_at = v_until,
      updated_at = now()
  where workspace_id = p_workspace_id;

  select * into v_row from public.workspace_ai_credits where workspace_id = p_workspace_id;
  return jsonb_build_object('ok', true, 'changed', true, 'monthly_allowance', v_allow, 'added', v_allow,
                            'carried_over', v_carry, 'carried_until', v_row.rollover_expires_at,
                            'balance', v_row.balance);
end;
$$;

revoke all on function public.set_workspace_ai_allowance(uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.set_workspace_ai_allowance(uuid, numeric, text, text) to service_role;

-- 4. Monthly refresh: remove expired carried credits, then refill as before
create or replace function public.reset_due_workspace_ai_credits()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.workspace_ai_credits;
  v_balance numeric(12,2);
  v_forfeit numeric(12,2);
  v_new_balance numeric(12,2);
  v_delta numeric(12,2);
  v_next_reset timestamptz;
  v_count int := 0;
  v_expired int := 0;
  v_idem_key text;
begin
  for v_row in
    select *
    from public.workspace_ai_credits
    where now() >= next_monthly_reset_at
       or (rollover_balance > 0 and rollover_expires_at is not null and rollover_expires_at <= now())
    for update skip locked
  loop
    v_balance := v_row.balance;

    if v_row.rollover_balance > 0 and v_row.rollover_expires_at is not null and v_row.rollover_expires_at <= now() then
      v_forfeit := least(v_row.rollover_balance, greatest(v_row.balance - v_row.reserved, 0));
      update public.workspace_ai_credits
      set balance = balance - v_forfeit, rollover_balance = 0, rollover_expires_at = null, updated_at = now()
      where workspace_id = v_row.workspace_id;
      if v_forfeit > 0 then
        insert into public.ai_credit_ledger (
          workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, feature, settled_at
        ) values (
          v_row.workspace_id,
          'rollover_expired:' || to_char(v_row.rollover_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'adjustment', 'settled', 0.00, -v_forfeit, 'rollover_expired', now()
        )
        on conflict (workspace_id, idempotency_key) do nothing;
      end if;
      v_balance := v_balance - v_forfeit;
      v_expired := v_expired + 1;
    end if;

    if now() >= v_row.next_monthly_reset_at then
      v_new_balance := greatest(v_balance, v_row.monthly_allowance);
      v_delta := round((v_new_balance - v_balance)::numeric, 2);
      v_next_reset := case
        when v_row.next_monthly_reset_at + interval '1 month' > now()
          then v_row.next_monthly_reset_at + interval '1 month'
        else now() + interval '1 month'
      end;
      v_idem_key := 'monthly_reset:' || to_char(v_next_reset at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

      update public.workspace_ai_credits
      set balance = v_new_balance,
          next_monthly_reset_at = v_next_reset,
          updated_at = now()
      where workspace_id = v_row.workspace_id;

      insert into public.ai_credit_ledger (
        workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, settled_at
      ) values (
        v_row.workspace_id, v_idem_key, 'monthly_reset', 'settled', 0.00, v_delta, now()
      )
      on conflict (workspace_id, idempotency_key) do nothing;

      v_count := v_count + 1;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'workspaces_reset', v_count, 'rollovers_expired', v_expired);
end;
$$;

revoke all on function public.reset_due_workspace_ai_credits() from public, anon, authenticated;
grant execute on function public.reset_due_workspace_ai_credits() to service_role;
