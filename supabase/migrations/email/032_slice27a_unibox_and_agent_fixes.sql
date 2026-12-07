-- Slice 27A: Reply Agent per-message idempotency, Unibox thread CRM state for organic threads,
-- and server-side scope/filter/sort support in Unibox RPCs.

-- 1. Add inbound_message_id to ai_agent_runs for strict per-message deduplication
ALTER TABLE public.ai_agent_runs
  ADD COLUMN IF NOT EXISTS inbound_message_id text;

CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_agent_inbound_msg
  ON public.ai_agent_runs (agent_id, inbound_message_id, outcome)
  WHERE inbound_message_id IS NOT NULL;

-- 2. Thread-level CRM state for organic / unlinked Unibox threads (where campaign_lead_id is NULL)
CREATE TABLE IF NOT EXISTS public.unibox_thread_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  thread_key text NOT NULL,
  crm_status text NOT NULL DEFAULT 'lead',
  crm_notes text,
  updated_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, thread_key)
);

CREATE INDEX IF NOT EXISTS idx_unibox_thread_states_ws_thread
  ON public.unibox_thread_states (workspace_id, thread_key);

ALTER TABLE public.unibox_thread_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members manage unibox_thread_states" ON public.unibox_thread_states;
CREATE POLICY "Workspace members manage unibox_thread_states"
  ON public.unibox_thread_states
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = unibox_thread_states.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = unibox_thread_states.workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    )
  );

GRANT ALL ON public.unibox_thread_states TO authenticated, service_role, postgres;

-- 3. Upgrade get_unibox_threads_page with p_scope, p_esp_type, p_has_ai_draft, p_sort & uts.crm_status
DROP FUNCTION IF EXISTS public.get_unibox_threads_page(uuid, uuid, uuid, uuid, boolean, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.get_unibox_threads_page(
  p_workspace_id uuid,
  p_campaign_id uuid DEFAULT NULL,
  p_account_id uuid DEFAULT NULL,
  p_assigned_to_user_id uuid DEFAULT NULL,
  p_unread_only boolean DEFAULT false,
  p_crm_status text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_scope text DEFAULT 'all',
  p_esp_type text DEFAULT NULL,
  p_has_ai_draft boolean DEFAULT false,
  p_sort text DEFAULT 'newest'
)
RETURNS TABLE (
  thread_key text,
  latest_message_id uuid,
  latest_received_at timestamptz,
  unread_count bigint,
  total_messages bigint,
  campaign_id uuid,
  campaign_lead_id uuid,
  lead_id uuid,
  email_account_id uuid,
  crm_status text,
  assigned_to_user_id uuid,
  total_threads bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_search text := NULLIF(LOWER(BTRIM(COALESCE(p_search, ''))), '');
  v_scope text := COALESCE(NULLIF(LOWER(BTRIM(COALESCE(p_scope, ''))), ''), 'all');
  v_esp text := NULLIF(LOWER(BTRIM(COALESCE(p_esp_type, ''))), '');
  v_sort text := COALESCE(NULLIF(LOWER(BTRIM(COALESCE(p_sort, ''))), ''), 'newest');
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.workspaces w
      WHERE w.id = p_workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    ) THEN
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
  WITH thread_agg AS (
    SELECT
      m.thread_key,
      COUNT(*) FILTER (WHERE m.direction = 'inbound' AND m.is_read = false) AS unread_count,
      COUNT(*) AS total_messages,
      MAX(m.received_at) AS max_received_at
    FROM public.messages m
    WHERE m.workspace_id = p_workspace_id
      AND (p_campaign_id IS NULL OR m.campaign_id = p_campaign_id)
      AND (p_account_id IS NULL OR m.email_account_id = p_account_id)
    GROUP BY m.thread_key
  ),
  latest_per_thread AS (
    SELECT DISTINCT ON (m.thread_key)
      m.thread_key,
      m.id AS latest_message_id,
      m.received_at AS latest_received_at,
      m.campaign_id,
      m.campaign_lead_id,
      m.lead_id,
      m.email_account_id,
      m.subject,
      m.body_text,
      m.from_email,
      m.to_email,
      m.ai_confidence
    FROM public.messages m
    WHERE m.workspace_id = p_workspace_id
      AND (p_campaign_id IS NULL OR m.campaign_id = p_campaign_id)
      AND (p_account_id IS NULL OR m.email_account_id = p_account_id)
    ORDER BY m.thread_key, m.received_at DESC, m.created_at DESC
  ),
  joined AS (
    SELECT
      lpt.thread_key,
      lpt.latest_message_id,
      lpt.latest_received_at,
      ta.unread_count,
      ta.total_messages,
      lpt.campaign_id,
      lpt.campaign_lead_id,
      lpt.lead_id,
      lpt.email_account_id,
      COALESCE(cl.crm_status, uts.crm_status, 'lead') AS crm_status,
      cl.assigned_to_user_id,
      COALESCE(dr.draft_conf, lpt.ai_confidence, -1) AS sort_confidence
    FROM latest_per_thread lpt
    JOIN thread_agg ta ON ta.thread_key = lpt.thread_key
    LEFT JOIN public.campaign_leads cl ON cl.id = lpt.campaign_lead_id
    LEFT JOIN public.unibox_thread_states uts
      ON uts.workspace_id = p_workspace_id AND uts.thread_key = lpt.thread_key
    LEFT JOIN public.leads ld ON ld.id = lpt.lead_id
    LEFT JOIN LATERAL (
      SELECT
        EXISTS (
          SELECT 1 FROM public.ai_reply_drafts d
          WHERE d.workspace_id = p_workspace_id
            AND d.thread_key = lpt.thread_key
            AND d.status = 'pending'
        ) AS has_draft,
        (
          SELECT MAX(d.confidence_score) FROM public.ai_reply_drafts d
          WHERE d.workspace_id = p_workspace_id
            AND d.thread_key = lpt.thread_key
            AND d.status = 'pending'
        ) AS draft_conf
    ) dr ON true
    WHERE (p_unread_only = false OR ta.unread_count > 0)
      AND (p_assigned_to_user_id IS NULL OR cl.assigned_to_user_id = p_assigned_to_user_id)
      AND (p_crm_status IS NULL OR p_crm_status = 'all' OR COALESCE(cl.crm_status, uts.crm_status, 'lead') = p_crm_status)
      AND (
        v_scope = 'all'
        OR (v_scope = 'campaign' AND (lpt.campaign_lead_id IS NOT NULL OR lpt.campaign_id IS NOT NULL))
        OR (v_scope = 'organic' AND lpt.campaign_lead_id IS NULL AND lpt.campaign_id IS NULL)
      )
      AND (v_esp IS NULL OR v_esp = 'all' OR COALESCE(ld.esp_type, 'other') = v_esp)
      AND (NOT COALESCE(p_has_ai_draft, false) OR dr.has_draft)
      AND (
        v_search IS NULL
        OR LOWER(COALESCE(lpt.subject, '')) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(lpt.body_text, '')) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(lpt.from_email, '')) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(lpt.to_email, '')) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(ld.email, '')) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(ld.first_name, '') || ' ' || COALESCE(ld.last_name, '')) LIKE '%' || v_search || '%'
      )
  )
  SELECT
    j.thread_key,
    j.latest_message_id,
    j.latest_received_at,
    j.unread_count,
    j.total_messages,
    j.campaign_id,
    j.campaign_lead_id,
    j.lead_id,
    j.email_account_id,
    j.crm_status,
    j.assigned_to_user_id,
    COUNT(*) OVER() AS total_threads
  FROM joined j
  ORDER BY
    CASE WHEN v_sort = 'oldest' THEN j.latest_received_at END ASC NULLS LAST,
    CASE WHEN v_sort = 'unread_first' THEN (CASE WHEN j.unread_count > 0 THEN 0 ELSE 1 END) END ASC NULLS LAST,
    CASE WHEN v_sort = 'highest_confidence' THEN j.sort_confidence END DESC NULLS LAST,
    j.latest_received_at DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_unibox_threads_page(uuid, uuid, uuid, uuid, boolean, text, text, integer, integer, text, text, boolean, text)
  TO authenticated, service_role, postgres;

-- 4. Upgrade get_unibox_folder_counts to include unibox_thread_states and p_scope
DROP FUNCTION IF EXISTS public.get_unibox_folder_counts(uuid, uuid);

CREATE OR REPLACE FUNCTION public.get_unibox_folder_counts(
  p_workspace_id uuid,
  p_user_id uuid DEFAULT NULL,
  p_scope text DEFAULT 'all'
)
RETURNS TABLE (
  total_threads bigint,
  unread_threads bigint,
  assigned_to_me bigint,
  crm_counts jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_scope text := COALESCE(NULLIF(LOWER(BTRIM(COALESCE(p_scope, ''))), ''), 'all');
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.workspaces w
      WHERE w.id = p_workspace_id
        AND (
          w.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.workspace_members wm
            WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid()
          )
        )
    ) THEN
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
  WITH per_thread AS (
    SELECT DISTINCT ON (m.thread_key)
      m.thread_key,
      m.campaign_id,
      m.campaign_lead_id
    FROM public.messages m
    WHERE m.workspace_id = p_workspace_id
    ORDER BY m.thread_key, m.received_at DESC, m.created_at DESC
  ),
  scoped_threads AS (
    SELECT pt.*
    FROM per_thread pt
    WHERE (
      v_scope = 'all'
      OR (v_scope = 'campaign' AND (pt.campaign_lead_id IS NOT NULL OR pt.campaign_id IS NOT NULL))
      OR (v_scope = 'organic' AND pt.campaign_lead_id IS NULL AND pt.campaign_id IS NULL)
    )
  ),
  unread_flags AS (
    SELECT
      m.thread_key,
      BOOL_OR(m.direction = 'inbound' AND m.is_read = false) AS has_unread
    FROM public.messages m
    WHERE m.workspace_id = p_workspace_id
    GROUP BY m.thread_key
  ),
  enriched AS (
    SELECT
      st.thread_key,
      COALESCE(uf.has_unread, false) AS has_unread,
      COALESCE(cl.crm_status, uts.crm_status, 'lead') AS crm_status,
      cl.assigned_to_user_id
    FROM scoped_threads st
    LEFT JOIN unread_flags uf ON uf.thread_key = st.thread_key
    LEFT JOIN public.campaign_leads cl ON cl.id = st.campaign_lead_id
    LEFT JOIN public.unibox_thread_states uts
      ON uts.workspace_id = p_workspace_id AND uts.thread_key = st.thread_key
  ),
  crm_agg AS (
    SELECT e.crm_status, COUNT(*)::bigint AS cnt
    FROM enriched e
    GROUP BY e.crm_status
  )
  SELECT
    (SELECT COUNT(*)::bigint FROM enriched) AS total_threads,
    (SELECT COUNT(*)::bigint FROM enriched WHERE has_unread) AS unread_threads,
    (SELECT COUNT(*)::bigint FROM enriched WHERE p_user_id IS NOT NULL AND assigned_to_user_id = p_user_id) AS assigned_to_me,
    COALESCE((SELECT jsonb_object_agg(crm_status, cnt) FROM crm_agg), '{}'::jsonb) AS crm_counts;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_unibox_folder_counts(uuid, uuid, text)
  TO authenticated, service_role, postgres;

NOTIFY pgrst, 'reload schema';
