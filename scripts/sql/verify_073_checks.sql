-- No rows back means migration 073 is in place.
select 'missing column email_accounts.' || c as problem
from unnest(array['credentials_key_status', 'credentials_key_checked_at']) as c
where not exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'email_accounts' and column_name = c)
union all
select 'missing check email_accounts_credentials_key_status_check'
where not exists (select 1 from pg_constraint
  where conname = 'email_accounts_credentials_key_status_check' and conrelid = 'public.email_accounts'::regclass)
union all
select 'missing trigger email_accounts_reset_credentials_key_check'
where not exists (select 1 from pg_trigger
  where tgname = 'email_accounts_reset_credentials_key_check' and tgrelid = 'public.email_accounts'::regclass and not tgisinternal)
union all
select 'signed-in users or visitors can read or change email_accounts.' || c
from unnest(array['credentials_key_status', 'credentials_key_checked_at']) as c,
     unnest(array['authenticated', 'anon']) as r
where has_column_privilege(r, 'public.email_accounts', c, 'SELECT')
   or has_column_privilege(r, 'public.email_accounts', c, 'INSERT')
   or has_column_privilege(r, 'public.email_accounts', c, 'UPDATE');
