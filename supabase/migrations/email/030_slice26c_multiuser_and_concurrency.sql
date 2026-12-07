-- Slice 26C: Multi-User Collaboration, Unibox Concurrency & Strict RBAC

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS sent_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sent_by_name text;

ALTER TABLE public.workspace_invites
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

DROP POLICY IF EXISTS "Workspace members can manage workspace invites" ON public.workspace_invites;
DROP POLICY IF EXISTS "Workspace owners and admins can manage workspace invites" ON public.workspace_invites;
CREATE POLICY "Workspace owners and admins can manage workspace invites"
  ON public.workspace_invites
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspaces w
      WHERE w.id = workspace_invites.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id
              AND wm.user_id = auth.uid()
              AND wm.role IN ('owner', 'admin')
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.workspaces w
      WHERE w.id = workspace_invites.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id
              AND wm.user_id = auth.uid()
              AND wm.role IN ('owner', 'admin')
          )
        )
    )
  );

NOTIFY pgrst, 'reload schema';
