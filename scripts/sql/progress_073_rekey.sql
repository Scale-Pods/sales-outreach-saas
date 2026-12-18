-- Progress of the inbox login re-encryption. When "not checked yet" is gone,
-- the old fallback key can be switched off (CREDENTIAL_LEGACY_KEY_FALLBACK=off).
select coalesce(credentials_key_status, 'not checked yet') as status, count(*) as inboxes
from public.email_accounts
group by 1
order by 1;
