-- 084: run AFTER the release that carries this file is live (the older app code still writes these two with
-- the signed-in user's own key). Safe to run more than once.

-- Creating workspaces straight from the browser key gave each new one a fresh set of free credits.
revoke insert, update, delete, truncate on public.workspaces from anon, authenticated;

-- A finished verification job set back to "queued" by a client was verified again without a new charge.
revoke update on public.verification_jobs from anon, authenticated;
