-- Company domain restriction & anti-abuse.
-- Safe to run more than once. Existing accounts are "grandfathered": nobody who can sign in today is locked out.
-- It does NOT replace public.handle_new_user() (workspace creation); the rules run in their own triggers.
-- Mirrors lib/platform/domain-restrictions.ts.

begin;

create table if not exists public.accounts (
    id               uuid primary key references auth.users (id) on delete cascade,
    email            text not null,
    is_grandfathered boolean not null default false,
    created_at       timestamptz not null default now()
);

create table if not exists public.company_domains (
    domain                 text primary key,
    primary_account_id     uuid references public.accounts (id) on delete set null,
    tier                   text not null default 'free' check (tier in ('free', 'basic', 'growth', 'enterprise')),
    is_free_tier_exhausted boolean not null default false,
    exhausted_at           timestamptz,
    is_exempt              boolean not null default false,
    created_at             timestamptz not null default now(),
    updated_at             timestamptz not null default now()
);

alter table public.accounts add column if not exists company_domain text references public.company_domains (domain);
create index if not exists idx_accounts_company_domain on public.accounts (company_domain);
create index if not exists idx_company_domains_primary on public.company_domains (primary_account_id);

insert into public.company_domains (domain, tier, is_exempt) values ('scalepods.co', 'enterprise', true)
on conflict (domain) do update set tier = 'enterprise', is_exempt = true;

-- Only the server reads these. A public read policy would let anyone list every customer's domain and plan.
alter table public.company_domains enable row level security;
alter table public.accounts enable row level security;
revoke all on public.company_domains, public.accounts from anon, authenticated;
grant select on public.accounts to authenticated;
grant all on public.company_domains, public.accounts to service_role;
drop policy if exists "Users can read their own account" on public.accounts;
create policy "Users can read their own account" on public.accounts for select using (id = (select auth.uid()));

create or replace function public.email_domain(p_email text) returns text
language sql immutable as $$
    select rtrim(lower(regexp_replace(trim(coalesce(p_email, '')), '^.*@', '')), '.')
$$;

create or replace function public.is_domain_exempt(p_domain text) returns boolean
language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.company_domains c
         where c.is_exempt and (lower(p_domain) = c.domain or right(lower(p_domain), length(c.domain) + 1) = '.' || c.domain)
    )
$$;

create or replace function public.is_blocked_consumer_domain(p_domain text) returns boolean
language sql immutable as $$
    select lower(trim(p_domain)) = any (array[
    'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.in', 'hotmail.com', 'hotmail.co.uk',
    'live.com', 'live.in', 'msn.com', 'yahoo.com', 'yahoo.in', 'yahoo.co.in',
    'yahoo.co.uk', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com', 'mac.com',
    'proton.me', 'protonmail.com', 'pm.me', 'zoho.com', 'zohomail.com', 'zohomail.in',
    'aol.com', 'rediffmail.com', 'rediff.com', 'gmx.com', 'gmx.net', 'mail.com',
    'yandex.com', 'yandex.ru', 'tutanota.com', 'fastmail.com', 'tempmail.com', 'temp-mail.org',
    '10minutemail.com', 'guerrillamail.com', 'sharklasers.com', 'mailinator.com', 'yopmail.com', 'trashmail.com',
    'throwawaymail.com', 'getnada.com', 'maildrop.cc', 'dispostable.com', 'fakeinbox.com', 'mohmal.com',
    'emailondeck.com'
    ])
$$;

create or replace function public.get_domain_max_accounts(p_tier text) returns integer
language sql immutable as $$
    select case p_tier when 'enterprise' then 10 when 'growth' then 5 else 3 end
$$;

-- p_account_id: an account that already exists (sign-in, email confirmation). Null for a new sign-up.
-- volatile: must see accounts committed while this transaction waited for the domain lock
create or replace function public.check_domain_admissibility(p_email text, p_account_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_domain    text := public.email_domain(p_email);
    v_account   public.accounts%rowtype;
    v_row       public.company_domains%rowtype;
    v_confirmed boolean := false;
    v_tier      text;
    v_max       integer;
    v_count     integer;
    v_base      jsonb;
begin
    v_base := jsonb_build_object('allowed', true, 'domain', v_domain, 'is_exempt', false, 'is_exhausted', false,
                                 'tier', 'free', 'current_count', null, 'max_accounts', null, 'code', 'OK', 'reason', null);
    if position('@' in coalesce(p_email, '')) = 0 or position('.' in v_domain) = 0 then
        return v_base || jsonb_build_object('allowed', false, 'code', 'INVALID_EMAIL', 'reason', 'Enter a valid email address.');
    end if;
    if public.is_domain_exempt(v_domain) then
        return v_base || jsonb_build_object('is_exempt', true, 'tier', 'enterprise');
    end if;

    select * into v_row from public.company_domains where domain = v_domain;
    v_tier := coalesce(v_row.tier, 'free');
    v_max := public.get_domain_max_accounts(v_tier);
    v_base := v_base || jsonb_build_object('tier', v_tier, 'max_accounts', v_max);

    if p_account_id is not null then
        select * into v_account from public.accounts where id = p_account_id;
        -- accounts that existed before these rules keep working
        if v_account.is_grandfathered and v_account.company_domain = v_domain then
            return v_base;
        end if;
        select u.email_confirmed_at is not null into v_confirmed from auth.users u where u.id = p_account_id;
    end if;

    if public.is_blocked_consumer_domain(v_domain) then
        return v_base || jsonb_build_object('allowed', false, 'code', 'BLOCKED_CONSUMER',
            'reason', 'Please use your work email. Personal and disposable addresses (Gmail, Outlook, Yahoo and so on) can''t create an account.');
    end if;
    if v_row.is_free_tier_exhausted and v_tier = 'free' then
        return v_base || jsonb_build_object('allowed', false, 'is_exhausted', true, 'code', 'FREE_TIER_EXHAUSTED',
            'reason', 'Your company''s free allowance is used up. Upgrade to a paid plan to continue.');
    end if;

    -- Only confirmed accounts take a seat, so nobody can fill a company's seats with addresses they don't own.
    -- An account that is already active is only compared with the ones created before it (after a downgrade, the oldest keep access).
    select count(*) into v_count
      from public.accounts a join auth.users u on u.id = a.id
     where a.company_domain = v_domain and u.email_confirmed_at is not null
       and a.id is distinct from p_account_id
       and (not coalesce(v_confirmed, false) or v_account.id is null or (a.created_at, a.id) < (v_account.created_at, v_account.id));
    v_base := v_base || jsonb_build_object('current_count', v_count);
    if v_count >= v_max then
        return v_base || jsonb_build_object('allowed', false, 'code', 'DOMAIN_ACCOUNT_LIMIT_REACHED',
            'reason', format('Your company already has %s accounts, the most its plan allows. Ask your admin to upgrade.', v_max));
    end if;
    return v_base;
end;
$$;

-- Stops the row itself, so the rules hold even for sign-ups that skip the app (Google, or the public API).
create or replace function public.enforce_company_domain() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    v jsonb;
begin
    if new.email is null or new.email = '' then
        return new;
    end if;
    if tg_op = 'UPDATE' and lower(new.email) = lower(coalesce(old.email, ''))
       and not (old.email_confirmed_at is null and new.email_confirmed_at is not null) then
        return new;
    end if;
    perform pg_advisory_xact_lock(hashtext('company_domain:' || public.email_domain(new.email)));
    v := public.check_domain_admissibility(new.email, case when tg_op = 'UPDATE' then new.id end);
    if not (v ->> 'allowed')::boolean then
        raise exception '%', v ->> 'reason' using errcode = '22023';
    end if;
    return new;
end;
$$;

create or replace function public.register_company_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    v_domain text := public.email_domain(new.email);
    v_exempt boolean;
begin
    if new.email is null or position('.' in v_domain) = 0 then
        return new;
    end if;
    v_exempt := public.is_domain_exempt(v_domain);
    insert into public.company_domains (domain, tier, is_exempt)
    values (v_domain, case when v_exempt then 'enterprise' else 'free' end, v_exempt)
    on conflict (domain) do nothing;
    insert into public.accounts (id, email, company_domain) values (new.id, lower(new.email), v_domain)
    on conflict (id) do update
        set email = excluded.email,
            is_grandfathered = public.accounts.is_grandfathered and public.accounts.company_domain = excluded.company_domain,
            company_domain = excluded.company_domain;
    if new.email_confirmed_at is not null then
        update public.company_domains set primary_account_id = new.id, updated_at = now()
         where domain = v_domain and primary_account_id is null;
    end if;
    return new;
end;
$$;

drop trigger if exists a_enforce_company_domain on auth.users;
create trigger a_enforce_company_domain before insert or update of email, email_confirmed_at on auth.users
    for each row execute function public.enforce_company_domain();
drop trigger if exists z_register_company_account on auth.users;
create trigger z_register_company_account after insert or update of email, email_confirmed_at on auth.users
    for each row execute function public.register_company_account();

-- A company's tier follows the best live subscription of any of its accounts.
create or replace function public.sync_company_tier(p_domain text) returns void
language plpgsql security definer set search_path = public as $$
declare
    v_rank integer;
begin
    select coalesce(max(case s.plan_slug when 'enterprise_monthly' then 3 when 'pro_monthly' then 2 when 'basic_monthly' then 1 else 0 end), 0)
      into v_rank
      from public.accounts a
      join public.workspaces w on w.owner_id = a.id
      join public.workspace_subscriptions s on s.workspace_id = w.id
     where a.company_domain = p_domain
       and (s.subscription_status in ('active', 'authenticated', 'pending')
            or (s.subscription_status = 'cancelled' and s.current_period_end > now()));
    update public.company_domains
       set tier = (array['free', 'basic', 'growth', 'enterprise'])[v_rank + 1], updated_at = now()
     where domain = p_domain and not is_exempt;
end;
$$;

create or replace function public.sync_company_tier_from_subscription() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    v_domain text;
begin
    begin
        select a.company_domain into v_domain
          from public.workspaces w join public.accounts a on a.id = w.owner_id
         where w.id = new.workspace_id;
        if v_domain is not null then
            perform public.sync_company_tier(v_domain);
        end if;
    exception when others then
        raise warning 'company tier sync failed: %', sqlerrm;  -- billing must never fail because of this
    end;
    return new;
end;
$$;

drop trigger if exists company_tier_follows_subscription on public.workspace_subscriptions;
create trigger company_tier_follows_subscription after insert or update on public.workspace_subscriptions
    for each row execute function public.sync_company_tier_from_subscription();

-- Free allowance used up (true) or restored (false). Nothing calls this automatically yet.
create or replace function public.set_free_tier_exhausted(p_domain text, p_exhausted boolean) returns void
language sql security definer set search_path = public as $$
    update public.company_domains
       set is_free_tier_exhausted = p_exhausted, exhausted_at = case when p_exhausted then now() end, updated_at = now()
     where domain = lower(p_domain) and not is_exempt
$$;

revoke all on function public.check_domain_admissibility(text, uuid), public.sync_company_tier(text), public.set_free_tier_exhausted(text, boolean),
    public.is_domain_exempt(text) from public, anon, authenticated;
grant execute on function public.check_domain_admissibility(text, uuid), public.sync_company_tier(text), public.set_free_tier_exhausted(text, boolean),
    public.is_domain_exempt(text) to service_role;

-- Existing users
insert into public.company_domains (domain, tier, is_exempt)
select distinct public.email_domain(u.email), case when public.is_domain_exempt(public.email_domain(u.email)) then 'enterprise' else 'free' end,
       public.is_domain_exempt(public.email_domain(u.email))
  from auth.users u
 where u.email is not null and position('.' in public.email_domain(u.email)) > 0
on conflict (domain) do nothing;

insert into public.accounts (id, email, company_domain, is_grandfathered, created_at)
select u.id, lower(u.email), public.email_domain(u.email), true, u.created_at
  from auth.users u
 where u.email is not null and position('.' in public.email_domain(u.email)) > 0
on conflict (id) do nothing;

update public.company_domains c
   set primary_account_id = (select a.id from public.accounts a where a.company_domain = c.domain order by a.created_at, a.id limit 1)
 where c.primary_account_id is null;

select public.sync_company_tier(domain) from public.company_domains;

notify pgrst, 'reload schema';

commit;
