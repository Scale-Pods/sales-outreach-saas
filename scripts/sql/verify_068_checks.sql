-- No rows back means migration 068 is in place.
select 'missing column leads.left_campaign_at' as problem
where not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'leads' and column_name = 'left_campaign_at'
)
union all
select 'missing trigger trg_campaign_leads_mark_left'
where not exists (
  select 1 from pg_trigger
  where tgname = 'trg_campaign_leads_mark_left' and tgrelid = 'public.campaign_leads'::regclass
)
union all
select 'missing function lead_cleanup_delete'
where to_regprocedure('public.lead_cleanup_delete(uuid,timestamptz,integer)') is null
union all
select 'missing function lead_cleanup_summary'
where to_regprocedure('public.lead_cleanup_summary(uuid,timestamptz)') is null
union all
select 'missing index idx_crm_tasks_lead_id'
where to_regclass('public.idx_crm_tasks_lead_id') is null
union all
select 'signed-in users can run lead_cleanup_delete'
where to_regprocedure('public.lead_cleanup_delete(uuid,timestamptz,integer)') is not null
  and has_function_privilege('authenticated', 'public.lead_cleanup_delete(uuid,timestamptz,integer)', 'execute')
union all
select 'lead_cleanup_delete does not keep leads in a list (run the latest 068)'
where to_regprocedure('public.lead_cleanup_delete(uuid,timestamptz,integer)') is not null
  and pg_get_functiondef(to_regprocedure('public.lead_cleanup_delete(uuid,timestamptz,integer)')) not ilike '%lead_list_members%'
union all
select 'lead_cleanup_summary does not keep leads in a list (run the latest 068)'
where to_regprocedure('public.lead_cleanup_summary(uuid,timestamptz)') is not null
  and pg_get_functiondef(to_regprocedure('public.lead_cleanup_summary(uuid,timestamptz)')) not ilike '%lead_list_members%';
