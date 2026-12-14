-- New plan limits (keep in step with lib/platform/plan-limits.ts).

-- Accounts per company domain: Free 3, Basic 5, Growth 8, Enterprise 10.
create or replace function public.get_domain_max_accounts(p_tier text) returns integer
language sql immutable as $$
    select case p_tier when 'enterprise' then 10 when 'growth' then 8 when 'basic' then 5 else 3 end
$$;

-- Every plan now calls 4 people at once. The Free plan used to lower this to 1.
update public.workspace_voice_settings set max_concurrent = 4 where max_concurrent < 4 and concurrency_unlocked = false;
