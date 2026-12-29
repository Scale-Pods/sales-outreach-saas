-- 085: plan credits follow the subscription's renewal, not the calendar, and add up.
--
-- * Each paid renewal (one per subscription billing period) ADDS that plan's monthly credits to what is left,
--   and starts the monthly send counter again.
-- * Workspaces that are not paying (Free, or a plan set by ScalePods) are topped up TO the plan's monthly
--   credits once a month, on the day the account was created.
-- * Changing plan only changes the allowance; the credits arrive with the payment.
--
-- Additive: the older app code keeps working after this runs. Safe to run more than once.

create or replace function public.grant_ai_plan_cycle(
  p_workspace_id uuid,
  p_cycle_key text,
  p_credits numeric,
  p_plan_key text,
  p_period_end timestamptz default null,
  p_mode text default 'add'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_allow numeric(12,2);
  v_row public.workspace_ai_credits;
  v_delta numeric(12,2);
  v_next timestamptz;
  v_ledger_id uuid;
begin
  if p_cycle_key is null or btrim(p_cycle_key) = '' or p_mode not in ('add', 'topup') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST');
  end if;
  v_allow := round(greatest(coalesce(p_credits, 0), 0)::numeric, 2);
  v_next := coalesce(p_period_end, now() + interval '1 month');

  perform public.ensure_workspace_ai_credits(p_workspace_id, 100.00);
  select * into v_row from public.workspace_ai_credits where workspace_id = p_workspace_id for update;

  insert into public.ai_credit_ledger (
    workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, feature, settled_at
  ) values (
    p_workspace_id, 'plan_cycle:' || left(p_cycle_key, 120), 'monthly_reset', 'settled', 0.00, 0.00, 'plan_cycle', now()
  )
  on conflict (workspace_id, idempotency_key) do nothing
  returning id into v_ledger_id;

  if v_ledger_id is null then
    return jsonb_build_object('ok', true, 'granted', false, 'balance', v_row.balance);
  end if;

  v_delta := case when p_mode = 'add' then v_allow else greatest(v_allow - v_row.balance, 0) end;

  update public.ai_credit_ledger set credits_delta = v_delta where id = v_ledger_id;
  update public.workspace_ai_credits
  set balance = balance + v_delta,
      monthly_allowance = v_allow,
      plan_tier = coalesce(nullif(left(p_plan_key, 32), ''), plan_tier),
      next_monthly_reset_at = v_next,
      updated_at = now()
  where workspace_id = p_workspace_id;

  if p_mode = 'add' then
    update public.workspace_quotas
    set monthly_sends_used = 0, cycle_resets_at = v_next, updated_at = now()
    where workspace_id = p_workspace_id;
  end if;

  return jsonb_build_object('ok', true, 'granted', true, 'added', v_delta, 'balance', v_row.balance + v_delta);
end;
$$;
revoke all on function public.grant_ai_plan_cycle(uuid, text, numeric, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.grant_ai_plan_cycle(uuid, text, numeric, text, timestamptz, text) to service_role;

-- Records the plan's allowance without adding credits (credits come with the payment, above).
create or replace function public.set_workspace_ai_plan_allowance(
  p_workspace_id uuid,
  p_allowance numeric,
  p_plan_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_allow numeric(12,2) := round(greatest(coalesce(p_allowance, 0), 0)::numeric, 2);
begin
  perform public.ensure_workspace_ai_credits(p_workspace_id, 100.00);
  update public.workspace_ai_credits
  set monthly_allowance = v_allow,
      plan_tier = coalesce(nullif(left(p_plan_key, 32), ''), plan_tier),
      updated_at = now()
  where workspace_id = p_workspace_id;
  return jsonb_build_object('ok', true, 'monthly_allowance', v_allow);
end;
$$;
revoke all on function public.set_workspace_ai_plan_allowance(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.set_workspace_ai_plan_allowance(uuid, numeric, text) to service_role;

-- Monthly sends: add in one statement, so two sends at the same moment both count.
create or replace function public.increment_monthly_sends(p_workspace_id uuid, p_count integer)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.workspace_quotas
  set monthly_sends_used = monthly_sends_used + greatest(coalesce(p_count, 0), 0), updated_at = now()
  where workspace_id = p_workspace_id;
$$;
revoke all on function public.increment_monthly_sends(uuid, integer) from public, anon, authenticated;
grant execute on function public.increment_monthly_sends(uuid, integer) to service_role;

-- The billing period each paying workspace is in today counts as already given, so the first new credits
-- arrive with its next renewal.
insert into public.ai_credit_ledger (
  workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, feature, settled_at
)
select s.workspace_id,
       'plan_cycle:' || s.razorpay_subscription_id || ':' || floor(extract(epoch from s.current_period_start))::bigint,
       'monthly_reset', 'settled', 0.00, 0.00, 'plan_cycle', now()
from public.workspace_subscriptions s
where s.razorpay_subscription_id is not null
  and s.current_period_start is not null
  and s.subscription_status in ('active', 'authenticated', 'pending')
on conflict (workspace_id, idempotency_key) do nothing;
