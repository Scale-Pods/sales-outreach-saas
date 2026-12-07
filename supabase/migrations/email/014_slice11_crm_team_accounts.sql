-- Migration 014: Slice 11 — Account Details, Master Leads CRM, Lists & Team Collaboration

-- 1. Account Details Drawer fields on email_accounts
ALTER TABLE public.email_accounts
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS min_wait_minutes integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS slow_ramp_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS slow_ramp_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS reply_to_email text;

-- 2. Cross-campaign deduplication flag on campaigns
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS skip_if_in_other_campaign boolean NOT NULL DEFAULT false;

-- 3. Master Lead Lists & Members
CREATE TABLE IF NOT EXISTS public.lead_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_lists_workspace
  ON public.lead_lists (workspace_id, created_at DESC);

ALTER TABLE public.lead_lists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage lead lists" ON public.lead_lists;
CREATE POLICY "Workspace members can manage lead lists"
  ON public.lead_lists
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

CREATE TABLE IF NOT EXISTS public.lead_list_members (
  list_id uuid NOT NULL REFERENCES public.lead_lists(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (list_id, lead_id)
);

ALTER TABLE public.lead_list_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage lead list members" ON public.lead_list_members;
CREATE POLICY "Workspace members can manage lead list members"
  ON public.lead_list_members
  FOR ALL
  TO authenticated
  USING (
    list_id IN (
      SELECT id FROM public.lead_lists
      WHERE workspace_id IN (SELECT public.get_user_workspace_ids())
    )
  )
  WITH CHECK (
    list_id IN (
      SELECT id FROM public.lead_lists
      WHERE workspace_id IN (SELECT public.get_user_workspace_ids())
    )
  );

-- 4. Multi-User Team Invites
CREATE TABLE IF NOT EXISTS public.workspace_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  token text NOT NULL UNIQUE,
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_workspace
  ON public.workspace_invites (workspace_id, created_at DESC);

ALTER TABLE public.workspace_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage workspace invites" ON public.workspace_invites;
CREATE POLICY "Workspace members can manage workspace invites"
  ON public.workspace_invites
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 5. Unibox Thread Assignment & Internal Team Notes
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS assigned_to_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_campaign_leads_assigned_user
  ON public.campaign_leads (workspace_id, assigned_to_user_id)
  WHERE assigned_to_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.unibox_internal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  thread_key text NOT NULL,
  author_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author_email text,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_unibox_internal_notes_thread
  ON public.unibox_internal_notes (workspace_id, thread_key, created_at ASC);

ALTER TABLE public.unibox_internal_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage internal notes" ON public.unibox_internal_notes;
CREATE POLICY "Workspace members can manage internal notes"
  ON public.unibox_internal_notes
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));
