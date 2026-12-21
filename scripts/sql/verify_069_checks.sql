-- No rows back means migration 069 is in place.
select 'missing table lead_gen_job_progress' as problem
where to_regclass('public.lead_gen_job_progress') is null
union all
select 'row level security is off on lead_gen_job_progress'
where to_regclass('public.lead_gen_job_progress') is not null
  and not exists (select 1 from pg_class where oid = to_regclass('public.lead_gen_job_progress') and relrowsecurity)
union all
select 'missing read policy on lead_gen_job_progress'
where not exists (select 1 from pg_policies
  where schemaname = 'public' and tablename = 'lead_gen_job_progress' and policyname = 'Workspace members read lead_gen_job_progress')
union all
select 'signed-in users can write lead_gen_job_progress'
where to_regclass('public.lead_gen_job_progress') is not null
  and (has_table_privilege('authenticated', 'public.lead_gen_job_progress', 'insert')
    or has_table_privilege('authenticated', 'public.lead_gen_job_progress', 'update')
    or has_table_privilege('authenticated', 'public.lead_gen_job_progress', 'delete'))
union all
select 'missing index idx_lead_gen_job_progress_client_ref'
where to_regclass('public.idx_lead_gen_job_progress_client_ref') is null
union all
select 'lead_gen_jobs status does not allow stopped'
where not exists (select 1 from pg_constraint
  where conname = 'lead_gen_jobs_status_check' and conrelid = 'public.lead_gen_jobs'::regclass
    and pg_get_constraintdef(oid) ilike '%stopped%')
union all
select 'the server can''t write lead_gen_job_progress'
where to_regclass('public.lead_gen_job_progress') is not null
  and not has_table_privilege('service_role', 'public.lead_gen_job_progress', 'insert,update');
