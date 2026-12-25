-- 085: credits add up at each renewal, once per period; Free is topped up, not added to.
insert into public.workspace_quotas(workspace_id, monthly_sends_used) values ('a0000000-0000-0000-0000-000000000000', 4000), ('b0000000-0000-0000-0000-000000000000', 10);
update public.workspace_ai_credits set balance = 40 where false;
-- A has 40 credits left when the first renewal is charged
select public.ensure_workspace_ai_credits('a0000000-0000-0000-0000-000000000000', 100);
update public.workspace_ai_credits set balance = 40 where workspace_id='a0000000-0000-0000-0000-000000000000';
select public.grant_ai_plan_cycle('a0000000-0000-0000-0000-000000000000','sub_1:1000',2500,'pro_monthly', now() + interval '1 month');
select case when balance = 2540 then 'PASS' else 'FAIL '||balance end as leftover_plus_new from public.workspace_ai_credits where workspace_id='a0000000-0000-0000-0000-000000000000';
select case when monthly_sends_used = 0 then 'PASS' else 'FAIL' end as sends_start_again from public.workspace_quotas where workspace_id='a0000000-0000-0000-0000-000000000000';
update public.workspace_quotas set monthly_sends_used = 7 where workspace_id='a0000000-0000-0000-0000-000000000000';
select public.grant_ai_plan_cycle('a0000000-0000-0000-0000-000000000000','sub_1:1000',2500,'pro_monthly', now() + interval '1 month');
select case when balance = 2540 then 'PASS' else 'FAIL '||balance end as same_period_only_once from public.workspace_ai_credits where workspace_id='a0000000-0000-0000-0000-000000000000';
select case when monthly_sends_used = 7 then 'PASS' else 'FAIL' end as repeat_does_not_reset_sends from public.workspace_quotas where workspace_id='a0000000-0000-0000-0000-000000000000';
select public.grant_ai_plan_cycle('a0000000-0000-0000-0000-000000000000','sub_1:2000',2500,'pro_monthly', now() + interval '2 months');
select case when balance = 5040 then 'PASS' else 'FAIL '||balance end as next_renewal_adds_up from public.workspace_ai_credits where workspace_id='a0000000-0000-0000-0000-000000000000';
-- plan change alone adds nothing
select public.set_workspace_ai_plan_allowance('a0000000-0000-0000-0000-000000000000', 10000, 'enterprise_monthly');
select case when balance = 5040 and monthly_allowance = 10000 then 'PASS' else 'FAIL' end as plan_change_adds_nothing from public.workspace_ai_credits where workspace_id='a0000000-0000-0000-0000-000000000000';
-- negative amounts add nothing
select public.grant_ai_plan_cycle('a0000000-0000-0000-0000-000000000000','sub_1:3000',-500,'pro_monthly');
select case when balance = 5040 then 'PASS' else 'FAIL '||balance end as negative_is_ignored from public.workspace_ai_credits where workspace_id='a0000000-0000-0000-0000-000000000000';
-- Free: topped up to 100, never above
select public.ensure_workspace_ai_credits('b0000000-0000-0000-0000-000000000000', 100);
update public.workspace_ai_credits set balance = 12 where workspace_id='b0000000-0000-0000-0000-000000000000';
select public.grant_ai_plan_cycle('b0000000-0000-0000-0000-000000000000','topup:free:1',100,'free', now() + interval '1 month','topup');
select case when balance = 100 then 'PASS' else 'FAIL '||balance end as free_topped_up from public.workspace_ai_credits where workspace_id='b0000000-0000-0000-0000-000000000000';
update public.workspace_ai_credits set balance = 900 where workspace_id='b0000000-0000-0000-0000-000000000000';
select public.grant_ai_plan_cycle('b0000000-0000-0000-0000-000000000000','topup:free:2',100,'free', now() + interval '1 month','topup');
select case when balance = 900 then 'PASS' else 'FAIL '||balance end as topup_keeps_leftover from public.workspace_ai_credits where workspace_id='b0000000-0000-0000-0000-000000000000';
select case when monthly_sends_used = 10 then 'PASS' else 'FAIL' end as topup_leaves_sends from public.workspace_quotas where workspace_id='b0000000-0000-0000-0000-000000000000';
select public.increment_monthly_sends('b0000000-0000-0000-0000-000000000000', 3), public.increment_monthly_sends('b0000000-0000-0000-0000-000000000000', -100);
select case when monthly_sends_used = 13 then 'PASS' else 'FAIL '||monthly_sends_used end as sends_add_and_ignore_negative from public.workspace_quotas where workspace_id='b0000000-0000-0000-0000-000000000000';
-- the period that was running when 085 ran is not granted a second time
select public.grant_ai_plan_cycle('a0000000-0000-0000-0000-000000000000','sub_live:1760000000',2500,'pro_monthly');
select case when balance = 5040 then 'PASS' else 'FAIL '||balance end as running_period_not_granted_again from public.workspace_ai_credits where workspace_id='a0000000-0000-0000-0000-000000000000';
