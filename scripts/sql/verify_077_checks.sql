-- No rows back means migration 077 is in place.
-- Read-only: it only looks at the constraint definitions.
select 'missing check email_accounts_provider_check' as problem
where not exists (select 1 from pg_constraint
  where conname = 'email_accounts_provider_check' and conrelid = 'public.email_accounts'::regclass)
union all
select 'email_accounts_provider_check does not allow microsoft_oauth'
where exists (select 1 from pg_constraint
  where conname = 'email_accounts_provider_check' and conrelid = 'public.email_accounts'::regclass
    and pg_get_constraintdef(oid) not like '%microsoft_oauth%')
union all
select 'an older provider check still blocks microsoft_oauth: ' || conname
from pg_constraint
where conrelid = 'public.email_accounts'::regclass
  and contype = 'c'
  and conname <> 'email_accounts_provider_check'
  and pg_get_constraintdef(oid) like '%google_oauth%'
  and pg_get_constraintdef(oid) not like '%microsoft_oauth%';
