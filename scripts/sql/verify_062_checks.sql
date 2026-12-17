-- Expect 0 rows after 062 is applied.
select 'job missing or inactive' as problem
 where not exists (select 1 from cron.job where jobname = 'scalepods-email-tick' and active and schedule = '* * * * *')
union all
select 'anon can call email_tick_ping' where has_function_privilege('anon', 'public.email_tick_ping()', 'EXECUTE')
union all
select 'authenticated can call email_tick_ping' where has_function_privilege('authenticated', 'public.email_tick_ping()', 'EXECUTE')
union all
select 'service_role can call email_tick_ping' where has_function_privilege('service_role', 'public.email_tick_ping()', 'EXECUTE')
union all
select 'more than one email tick job' where (select count(*) from cron.job where jobname = 'scalepods-email-tick') > 1;
