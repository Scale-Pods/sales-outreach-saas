-- Test for 076. Run it with scripts/sql/run_076_rollover_test.sh on an empty local database.
\set ON_ERROR_STOP 1
insert into public.workspaces values ('aaaaaaaa-0000-0000-0000-000000000001'),('aaaaaaaa-0000-0000-0000-000000000002'),('aaaaaaaa-0000-0000-0000-000000000003'),('aaaaaaaa-0000-0000-0000-000000000004');
create temp table r(name text, ok boolean, info text);
-- 1 upgrade
select public.ensure_workspace_ai_credits('aaaaaaaa-0000-0000-0000-000000000001', 500);
select public.charge_ai_credits('aaaaaaaa-0000-0000-0000-000000000001','k1',200,'leads.search');
select public.set_workspace_ai_allowance('aaaaaaaa-0000-0000-0000-000000000001',2500,'pro_monthly','c1');
insert into r select 'upgrade carries 300 + 2500', balance=2800 and rollover_balance=300 and rollover_expires_at > now()+interval '27 days' and rollover_expires_at=next_monthly_reset_at and monthly_allowance=2500, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000001';
select public.charge_ai_credits('aaaaaaaa-0000-0000-0000-000000000001','k2',100,'leads.search');
insert into r select 'spend uses carried first', balance=2700 and rollover_balance=200, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000001';
select public.charge_ai_credits('aaaaaaaa-0000-0000-0000-000000000001','k3',250,'leads.search');
insert into r select 'carried used up', balance=2450 and rollover_balance=0 and rollover_expires_at is null, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000001';
insert into r select 'same plan again is a no-op', (public.set_workspace_ai_allowance('aaaaaaaa-0000-0000-0000-000000000001',2500,'pro_monthly','c9')->>'changed')='false', null;
insert into r select 'ledger plan_change +2500', exists(select 1 from public.ai_credit_ledger where workspace_id='aaaaaaaa-0000-0000-0000-000000000001' and feature='plan_change' and credits_delta=2500), null;
-- 2 downgrade then expiry
select public.ensure_workspace_ai_credits('aaaaaaaa-0000-0000-0000-000000000002', 2500);
select public.charge_ai_credits('aaaaaaaa-0000-0000-0000-000000000002','k1',500,'email.reply_agent');
select public.set_workspace_ai_allowance('aaaaaaaa-0000-0000-0000-000000000002',500,'basic_monthly','c2');
insert into r select 'downgrade carries 2000 + 500', balance=2500 and rollover_balance=2000 and monthly_allowance=500, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000002';
update public.workspace_ai_credits set rollover_expires_at=now()-interval '1 minute', next_monthly_reset_at=now()-interval '1 minute' where workspace_id='aaaaaaaa-0000-0000-0000-000000000002';
select public.charge_ai_credits('aaaaaaaa-0000-0000-0000-000000000002','k2',300,'email.reply_agent');
insert into r select 'spend before expiry', balance=2200 and rollover_balance=1700, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000002';
insert into r select 'reset result', (x->>'rollovers_expired')::int>=1 and (x->>'workspaces_reset')::int>=1, x::text from (select public.reset_due_workspace_ai_credits() x) s;
insert into r select 'expired carried removed, refill to 500', balance=500 and rollover_balance=0 and next_monthly_reset_at>now(), balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000002';
insert into r select 'ledger rollover_expired -1700', exists(select 1 from public.ai_credit_ledger where workspace_id='aaaaaaaa-0000-0000-0000-000000000002' and feature='rollover_expired' and credits_delta=-1700), null;
insert into r select 'reset twice is stable', (public.reset_due_workspace_ai_credits()->>'workspaces_reset')::int=0, null;
-- 3 same plan in same cycle is not granted twice
select public.ensure_workspace_ai_credits('aaaaaaaa-0000-0000-0000-000000000003', 100);
select public.set_workspace_ai_allowance('aaaaaaaa-0000-0000-0000-000000000003',2500,'pro_monthly','p1');
select public.charge_ai_credits('aaaaaaaa-0000-0000-0000-000000000003','k1',1000,'x');
select public.set_workspace_ai_allowance('aaaaaaaa-0000-0000-0000-000000000003',100,'free','p1');
insert into r select 'to free carries 1600 + 100', balance=1700 and rollover_balance=1600, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000003';
insert into r select 'back to pro same cycle adds nothing', (x->>'added')::numeric=0, x::text from (select public.set_workspace_ai_allowance('aaaaaaaa-0000-0000-0000-000000000003',2500,'pro_monthly','p1') x) s;
insert into r select 'balance unchanged, allowance set', balance=1700 and monthly_allowance=2500, balance||'/'||rollover_balance from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000003';
-- 4 reserved credits are never forfeited
select public.ensure_workspace_ai_credits('aaaaaaaa-0000-0000-0000-000000000004', 500);
update public.workspace_ai_credits set reserved=450, rollover_balance=480, rollover_expires_at=now()-interval '1 minute' where workspace_id='aaaaaaaa-0000-0000-0000-000000000004';
select public.reset_due_workspace_ai_credits();
insert into r select 'reserved kept', balance=450 and reserved=450 and rollover_balance=0, balance||'/'||reserved from public.workspace_ai_credits where workspace_id='aaaaaaaa-0000-0000-0000-000000000004';
-- 5 signature
insert into r select 'only the 4-arg function', (select count(*) from pg_proc where proname='set_workspace_ai_allowance')=1, null;
insert into r select '3 named args still work', (public.set_workspace_ai_allowance(p_workspace_id=>'aaaaaaaa-0000-0000-0000-000000000004', p_allowance=>2500, p_plan_key=>'pro_monthly')->>'ok')='true', null;
insert into r select 'anon cannot run it', not has_function_privilege('anon','public.set_workspace_ai_allowance(uuid,numeric,text,text)','execute'), null;
select name, ok, info from r order by ok, name;
select count(*) filter (where ok) pass, count(*) filter (where not ok or ok is null) fail from r;
