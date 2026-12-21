-- 056: one central credit pool for every paid action, and monthly credits that follow the plan.
--
-- * ai_credit_ledger.feature records what each charge was for (reply sorting, reply agent,
--   copilot, lead generation, email verification), so admins can see spend per feature.
-- * charge_ai_credits: one-step charge for background work (no reserve/settle round trip).
--   Refuses with INSUFFICIENT_CREDITS instead of going below zero; with p_allow_partial it takes
--   whatever is left (for work that already ran). Idempotent per key.
-- * set_workspace_ai_allowance: sets a workspace's monthly credits from its plan. On an
--   upgrade the difference is added to the balance once (idempotent per plan and month);
--   on a downgrade the current balance is kept and the lower allowance applies from the
--   next monthly refill.
-- Strictly additive and safe to run more than once.

alter table public.ai_credit_ledger add column if not exists feature text;

create index if not exists idx_ai_credit_ledger_ws_feature_created
  on public.ai_credit_ledger (workspace_id, feature, created_at desc);

create or replace function public.charge_ai_credits(
  p_workspace_id uuid,
  p_idempotency_key text,
  p_credits numeric,
  p_feature text,
  p_provider_cost_usd numeric default 0,
  p_model text default null,
  p_input_tokens integer default 0,
  p_output_tokens integer default 0,
  p_user_id uuid default null,
  p_allow_partial boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_amount numeric(10,2);
  v_credits public.workspace_ai_credits;
  v_existing public.ai_credit_ledger;
  v_available numeric(12,2);
  v_ledger_id uuid;
begin
  if p_idempotency_key is null or btrim(p_idempotency_key) = '' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_IDEMPOTENCY_KEY');
  end if;

  v_amount := round(greatest(coalesce(p_credits, 0), 0)::numeric, 2);
  perform public.ensure_workspace_ai_credits(p_workspace_id, 100.00);

  select * into v_credits
  from public.workspace_ai_credits
  where workspace_id = p_workspace_id
  for update;

  select * into v_existing
  from public.ai_credit_ledger
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;

  if found then
    return jsonb_build_object(
      'ok', true, 'idempotent', true, 'code', 'IDEMPOTENT_REPLAY',
      'charged', -v_existing.credits_delta,
      'balance', v_credits.balance,
      'available', greatest(v_credits.balance - v_credits.reserved, 0)
    );
  end if;

  v_available := v_credits.balance - v_credits.reserved;
  -- Work that already ran (a finished model call) takes what is left instead of being refused.
  if p_allow_partial and v_available < v_amount then
    v_amount := greatest(v_available, 0);
  end if;
  if v_available < v_amount then
    return jsonb_build_object(
      'ok', false, 'idempotent', false, 'code', 'INSUFFICIENT_CREDITS',
      'required', v_amount,
      'balance', v_credits.balance,
      'available', greatest(v_available, 0)
    );
  end if;

  if v_amount > 0 then
    update public.workspace_ai_credits
    set balance = balance - v_amount, updated_at = now()
    where workspace_id = p_workspace_id
    returning * into v_credits;
  end if;

  insert into public.ai_credit_ledger (
    workspace_id, user_id, idempotency_key, tier, status, reserved_amount, credits_delta,
    provider_cost_usd, input_tokens, output_tokens, model, feature, settled_at
  ) values (
    p_workspace_id, p_user_id, p_idempotency_key, 'metered_agent', 'settled', 0.00, -v_amount,
    round(greatest(coalesce(p_provider_cost_usd, 0), 0)::numeric, 6),
    greatest(coalesce(p_input_tokens, 0), 0), greatest(coalesce(p_output_tokens, 0), 0),
    p_model, left(p_feature, 64), now()
  )
  returning id into v_ledger_id;

  return jsonb_build_object(
    'ok', true, 'idempotent', false, 'code', 'CHARGED',
    'ledger_id', v_ledger_id,
    'charged', v_amount,
    'balance', v_credits.balance,
    'available', greatest(v_credits.balance - v_credits.reserved, 0)
  );
end;
$$;

revoke all on function public.charge_ai_credits(uuid, text, numeric, text, numeric, text, integer, integer, uuid, boolean) from public, anon, authenticated;
grant execute on function public.charge_ai_credits(uuid, text, numeric, text, numeric, text, integer, integer, uuid, boolean) to service_role;

create or replace function public.set_workspace_ai_allowance(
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
  v_allow numeric(12,2);
  v_row public.workspace_ai_credits;
  v_delta numeric(12,2);
  v_ledger_id uuid;
  v_key text;
begin
  v_allow := round(greatest(coalesce(p_allowance, 0), 0)::numeric, 2);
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

  v_delta := greatest(v_allow - v_row.monthly_allowance, 0);

  update public.workspace_ai_credits
  set monthly_allowance = v_allow,
      plan_tier = coalesce(nullif(left(p_plan_key, 32), ''), plan_tier),
      updated_at = now()
  where workspace_id = p_workspace_id;

  if v_delta > 0 then
    v_key := 'plan_allowance:' || coalesce(p_plan_key, 'unknown') || ':' || v_allow::text || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM');
    insert into public.ai_credit_ledger (
      workspace_id, idempotency_key, tier, status, reserved_amount, credits_delta, feature, settled_at
    ) values (
      p_workspace_id, v_key, 'adjustment', 'settled', 0.00, v_delta, 'plan_allowance', now()
    )
    on conflict (workspace_id, idempotency_key) do nothing
    returning id into v_ledger_id;

    if v_ledger_id is not null then
      update public.workspace_ai_credits
      set balance = balance + v_delta, updated_at = now()
      where workspace_id = p_workspace_id;
    else
      v_delta := 0;
    end if;
  end if;

  select * into v_row from public.workspace_ai_credits where workspace_id = p_workspace_id;
  return jsonb_build_object('ok', true, 'changed', true, 'monthly_allowance', v_allow, 'added', v_delta, 'balance', v_row.balance);
end;
$$;

revoke all on function public.set_workspace_ai_allowance(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.set_workspace_ai_allowance(uuid, numeric, text) to service_role;
