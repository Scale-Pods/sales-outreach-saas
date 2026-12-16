-- Local check for migration 057 (run setup, then the migration twice, then this file as postgres).
-- Expected: member reads/updates of credentials_encrypted and SELECT * denied; safe columns work;
-- member cannot call increment_email_account_sent; service role increments 3 -> 4 -> 5.
\set ON_ERROR_STOP 0
set role authenticated;
select 'member reads safe cols', email, emails_sent_today from email_accounts;
select 'member reads secret', credentials_encrypted from email_accounts;
select 'member select star', * from email_accounts;
update email_accounts set credentials_encrypted='X';
update email_accounts set display_name='ok' returning 'member updates display_name', display_name;
insert into email_accounts(id,email,credentials_encrypted) values ('00000000-0000-0000-0000-000000000002','b@x.com','S');
insert into email_accounts(id,email) values ('00000000-0000-0000-0000-000000000003','c@x.com') returning 'member insert w/o secret ok', id;
select 'member calls rpc', increment_email_account_sent('00000000-0000-0000-0000-000000000001');
reset role;
set role anon;
select 'anon select', email from email_accounts;
reset role;
set role service_role;
select 'service rpc', increment_email_account_sent('00000000-0000-0000-0000-000000000001', '2026-12-16T10:00:00Z');
select 'service rpc again', increment_email_account_sent('00000000-0000-0000-0000-000000000001', '2026-12-16T10:00:01Z');
select 'service reads', credentials_encrypted, emails_sent_today, consecutive_hard_bounces, pause_reason, last_sent_at from email_accounts where id='00000000-0000-0000-0000-000000000001';
