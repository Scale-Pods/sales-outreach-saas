-- Local check for migration 060. Setup: roles anon/authenticated/service_role, a workspaces(id)
-- table, then shared/20261214_ai_usage_log.sql, then 060 twice. Expected: 5.51, 0, then denied.
insert into ai_usage_log(workspace_id,key_owner,provider,model,feature,input_tokens,cached_input_tokens,output_tokens,cost_usd,created_at) values
('00000000-0000-0000-0000-000000000001','platform','p','m','f',0,0,0,0.5,'2026-12-10'),
('00000000-0000-0000-0000-000000000001','platform','p','m','f',1000000,0,1000000,null,'2026-12-10'),
('00000000-0000-0000-0000-000000000001','platform','p','m','f',0,0,0,null,'2026-12-11'),
('00000000-0000-0000-0000-000000000001','workspace','p','m','f',0,0,0,9,'2026-12-11'),
('00000000-0000-0000-0000-000000000001','platform','p','m','f',0,0,0,7,'2026-11-30'),
('00000000-0000-0000-0000-000000000002','platform','p','m','f',0,0,0,3,'2026-12-11');
set role service_role;
select 'ws1 december (expect 5.51)', ai_workspace_spend_usd('00000000-0000-0000-0000-000000000001','2026-12-01');
select 'no rows (expect 0)', ai_workspace_spend_usd('00000000-0000-0000-0000-000000000009','2026-12-01');
reset role; set role authenticated;
select 'member (expect permission denied)', ai_workspace_spend_usd('00000000-0000-0000-0000-000000000001','2026-12-01');
