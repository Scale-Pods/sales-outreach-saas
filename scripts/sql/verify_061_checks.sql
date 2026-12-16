-- After 061: anon and authenticated cannot run these; service_role can. Expect 0 rows.
select fn, r from (values
  ('public.try_acquire_worker_lock(text, integer)'),
  ('public.release_worker_lock(text)'),
  ('public.claim_next_campaign_lead(uuid)'),
  ('public.claim_due_campaign_leads(integer, uuid)'),
  ('public.get_unibox_threads_page(uuid, uuid, uuid, uuid, boolean, text, text, integer, integer, text, text, boolean, text)'),
  ('public.get_unibox_folder_counts(uuid, uuid, text)')
) f(fn) cross join (values ('anon'), ('authenticated'), ('service_role')) x(r)
where to_regprocedure(fn) is not null
  and has_function_privilege(r, to_regprocedure(fn), 'execute') <> (r = 'service_role');
