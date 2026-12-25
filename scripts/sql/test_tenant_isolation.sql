-- Checks after 083, 084 and 085. Every line must print PASS.
create or replace function public.test_refused(p_sql text) returns text language plpgsql as $f$
begin
  begin
    execute p_sql;
  exception when insufficient_privilege or check_violation then
    return 'PASS';
  end;
  return 'FAIL (allowed): ' || p_sql;
end $f$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select public.test_refused($$insert into public.workspace_members values ('a0000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000000b','owner')$$) as join_other_workspace;
select public.test_refused($$update public.workspace_members set workspace_id='a0000000-0000-0000-0000-000000000000' where user_id=auth.uid()$$) as move_own_membership;
select public.test_refused($$insert into public.workspaces(name, owner_id) values ('extra', auth.uid())$$) as create_workspace_for_free_credits;
select public.test_refused($$insert into public.workspace_credit_wallets values ('b0000000-0000-0000-0000-000000000000', 999999)$$) as write_own_balance;
select public.test_refused($$insert into public.verification_jobs(workspace_id, status) values ('b0000000-0000-0000-0000-000000000000','queued')$$) as free_verification_job;
-- B's own rows that point at A's records
select public.test_refused($$insert into public.campaign_accounts values ('b2000000-0000-0000-0000-000000000000','a3000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000')$$) as use_others_mailbox;
select public.test_refused($$insert into public.campaign_steps(workspace_id, campaign_id) values ('b0000000-0000-0000-0000-000000000000','a2000000-0000-0000-0000-000000000000')$$) as add_step_to_others_campaign;
select public.test_refused($$insert into public.campaign_leads(workspace_id, campaign_id, lead_id) values ('b0000000-0000-0000-0000-000000000000','b2000000-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000')$$) as use_others_lead;
select public.test_refused($$insert into public.crm_deals(workspace_id, lead_id) values ('b0000000-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000')$$) as deal_on_others_lead;
select public.test_refused($$insert into public.lead_list_members values ('a4000000-0000-0000-0000-000000000000','b1000000-0000-0000-0000-000000000000')$$) as mix_lead_list;
select public.test_refused($$insert into public.ai_agent_uploads(workspace_id, storage_path) values ('b0000000-0000-0000-0000-000000000000','a0000000-0000-0000-0000-000000000000/x.png')$$) as point_at_others_file;
select public.test_refused($$insert into public.ai_agent_uploads(workspace_id, storage_path) values ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000/../a0000000-0000-0000-0000-000000000000/x.png')$$) as path_with_dots;
-- B's own normal writes still work
insert into public.campaign_accounts values ('b2000000-0000-0000-0000-000000000000','b3000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000');
insert into public.campaign_leads(workspace_id, campaign_id, lead_id) values ('b0000000-0000-0000-0000-000000000000','b2000000-0000-0000-0000-000000000000','b1000000-0000-0000-0000-000000000000');
update public.campaign_leads set status='paused' where workspace_id='b0000000-0000-0000-0000-000000000000';
insert into public.campaign_steps(workspace_id, campaign_id) values ('b0000000-0000-0000-0000-000000000000','b2000000-0000-0000-0000-000000000000');
insert into public.ai_agent_uploads(workspace_id, storage_path) values ('b0000000-0000-0000-0000-000000000000','b0000000-0000-0000-0000-000000000000/x.png');
select 'PASS' as own_writes_still_work, (select count(*) from public.workspace_members) as own_memberships_visible;
select public.test_refused($$select public.grant_ai_plan_cycle('b0000000-0000-0000-0000-000000000000','x',100000,'enterprise_monthly')$$) as customer_cannot_grant_credits;
reset role;
