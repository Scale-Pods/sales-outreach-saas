-- 061: Internal database functions can no longer be called with the public (anon) key or a
-- signed-in user's key. They are called only by the server with the service role.
--
-- Why: these functions are SECURITY DEFINER and skip their workspace check when there is no
-- signed-in user (auth.uid() IS NULL). The anon key ships to the browser, so anyone holding it
-- could call /rest/v1/rpc/get_unibox_threads_page for a workspace id and read inbox threads,
-- claim campaign leads, or take/free the sending worker's lock (stopping or doubling sends).
--
-- Safe to apply: every caller in the app uses the service-role client (createAdminClient).
-- Undo: GRANT EXECUTE ON FUNCTION ... TO anon, authenticated;

DO $$
DECLARE
  fn text;
  fns text[] := ARRAY[
    'public.try_acquire_worker_lock(text, integer)',
    'public.release_worker_lock(text)',
    'public.claim_next_campaign_lead(uuid)',
    'public.claim_due_campaign_leads(integer, uuid)',
    'public.get_unibox_threads_page(uuid, uuid, uuid, uuid, boolean, text, text, integer, integer, text, text, boolean, text)',
    'public.get_unibox_folder_counts(uuid, uuid, text)'
  ];
BEGIN
  FOREACH fn IN ARRAY fns LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    END IF;
  END LOOP;
END $$;
