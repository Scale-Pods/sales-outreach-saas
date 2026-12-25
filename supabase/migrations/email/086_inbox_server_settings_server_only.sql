-- 086: inbox server settings can only be changed through the app. Run by hand, after review.
--
-- Any signed-in member could change an inbox's mail server straight in the database (with the public
-- API key, skipping the app's owner/admin check), so that the app would then send that inbox's login
-- to a server of their choosing. The app itself creates inboxes with the server key and never changes
-- these columns as the signed-in user, so this is safe before or after the release. Safe to re-run.

revoke insert on public.email_accounts from authenticated;
revoke update (email, provider, smtp_host, smtp_port, imap_host, imap_port, imap_enabled, workspace_id, user_id)
  on public.email_accounts from authenticated;

-- Removing an inbox is for the workspace owner or an admin, as in the app.
drop policy if exists "Only owners and admins delete email accounts" on public.email_accounts;
create policy "Only owners and admins delete email accounts"
  on public.email_accounts
  as restrictive
  for delete
  to authenticated
  using (
    exists (select 1 from public.workspaces w where w.id = email_accounts.workspace_id and w.owner_id = (select auth.uid()))
    or exists (
      select 1 from public.workspace_members m
      where m.workspace_id = email_accounts.workspace_id and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
    )
  );
