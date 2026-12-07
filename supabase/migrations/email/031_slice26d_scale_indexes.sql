-- Slice 26D: High-Volume Scale Indexes & Paginated Unibox Thread RPCs

-- 1. Worker atomic due-lead claim (matches claim_next_campaign_lead WHERE + ORDER BY)
CREATE INDEX IF NOT EXISTS idx_campaign_leads_due_claim
  ON public.campaign_leads (campaign_id, next_send_at ASC NULLS FIRST, created_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_campaign_leads_campaign_ws_created
  ON public.campaign_leads (campaign_id, workspace_id, created_at DESC);

-- 2. Unibox 1,000+ thread pagination & latest-message-per-thread index
CREATE INDEX IF NOT EXISTS idx_messages_unibox_thread_desc
  ON public.messages (workspace_id, thread_key, received_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_unibox_ws_received_desc
  ON public.messages (workspace_id, received_at DESC);

-- 3. Master Leads CRM paginated directory
CREATE INDEX IF NOT EXISTS idx_leads_ws_created_ver
  ON public.leads (workspace_id, created_at DESC, verification_status);

-- 4. Global DNC blocklist batch check
CREATE INDEX IF NOT EXISTS idx_global_blocklist_ws_value
  ON public.global_blocklist (workspace_id, value);

-- 5. Campaign unique human open/click aggregation (covers index-only count scans)
CREATE INDEX IF NOT EXISTS idx_tracking_events_human_agg
  ON public.email_tracking_events (campaign_id, event_type, campaign_lead_id)
  WHERE is_bot = false;

-- 6. Fast DB-level Unibox Thread Pagination RPC (eliminates Node-side full table scans)
CREATE OR REPLACE FUNCTION public.get_unibox_threads_page(
  p_workspace_id uuid,
  p_campaign_id uuid DEFAULT NULL,
  p_account_id uuid DEFAULT NULL,
  p_assigned_to_user_id uuid DEFAULT NULL,
  p_unread_only boolean DEFAULT false,
  p_crm_status text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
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
      m.to_email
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
      COALESCE(cl.crm_status, 'lead') AS crm_status,
      cl.assigned_to_user_id
    FROM latest_per_thread lpt
    JOIN thread_agg ta ON ta.thread_key = lpt.thread_key
    LEFT JOIN public.campaign_leads cl ON cl.id = lpt.campaign_lead_id
    LEFT JOIN public.leads ld ON ld.id = lpt.lead_id
    WHERE (p_unread_only = false OR ta.unread_count > 0)
      AND (p_assigned_to_user_id IS NULL OR cl.assigned_to_user_id = p_assigned_to_user_id)
      AND (p_crm_status IS NULL OR p_crm_status = 'all' OR COALESCE(cl.crm_status, 'lead') = p_crm_status)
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
  ORDER BY j.latest_received_at DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_unibox_threads_page(uuid, uuid, uuid, uuid, boolean, text, text, integer, integer)
  TO authenticated, service_role, postgres;

-- 7. Accurate DB-level Unibox Folder & CRM Status Sidebar Counts RPC
CREATE OR REPLACE FUNCTION public.get_unibox_folder_counts(
  p_workspace_id uuid,
  p_user_id uuid DEFAULT NULL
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
      m.campaign_lead_id
    FROM public.messages m
    WHERE m.workspace_id = p_workspace_id
    ORDER BY m.thread_key, m.received_at DESC, m.created_at DESC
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
      pt.thread_key,
      COALESCE(uf.has_unread, false) AS has_unread,
      COALESCE(cl.crm_status, 'lead') AS crm_status,
      cl.assigned_to_user_id
    FROM per_thread pt
    LEFT JOIN unread_flags uf ON uf.thread_key = pt.thread_key
    LEFT JOIN public.campaign_leads cl ON cl.id = pt.campaign_lead_id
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

GRANT EXECUTE ON FUNCTION public.get_unibox_folder_counts(uuid, uuid)
  TO authenticated, service_role, postgres;

NOTIFY pgrst, 'reload schema';
