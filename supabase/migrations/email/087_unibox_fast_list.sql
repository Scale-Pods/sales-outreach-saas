-- 087: a faster Unibox list. Safe to run more than once. The app works without it (it falls back to
-- the old, slower list) until it has run.
--
-- What changes:
-- * get_unibox_list returns one ready page in one call: conversations are filtered (tab, date range,
--   campaign scope) BEFORE paging, tab counts cover the whole list, and only the rows on the page are
--   read in full (no email bodies are sorted or sent to the server, just a short preview).
-- * A "campaign" conversation is one holding any campaign email, so only those are read, through a
--   small index, however much other mail the inboxes hold.
-- * get_unibox_folder_counts reads no email bodies and counts the same conversations.

create index if not exists idx_messages_campaign_threads
  on public.messages (workspace_id, thread_key)
  where campaign_id is not null or campaign_lead_id is not null;

create or replace function public.get_unibox_list(
  p_workspace_id uuid,
  p_scope text default 'campaign',
  p_view text default 'all',
  p_campaign_id uuid default null,
  p_account_id uuid default null,
  p_assigned_to_user_id uuid default null,
  p_unread_only boolean default false,
  p_crm_status text default null,
  p_esp_type text default null,
  p_has_ai_draft boolean default false,
  p_search text default null,
  p_sort text default 'newest',
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 15,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set work_mem = '32MB'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 15), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_scope text := coalesce(nullif(lower(btrim(coalesce(p_scope, ''))), ''), 'all');
  v_view text := coalesce(nullif(lower(btrim(coalesce(p_view, ''))), ''), 'all');
  v_sort text := coalesce(nullif(lower(btrim(coalesce(p_sort, ''))), ''), 'newest');
  v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_esp text := nullif(nullif(lower(btrim(coalesce(p_esp_type, ''))), ''), 'all');
  v_crm text := nullif(nullif(p_crm_status, ''), 'all');
  v_result jsonb;
begin
  -- Which conversations to read at all. Campaign scope: only those holding campaign mail (small index),
  -- looked up one by one so other mail is never scanned. Other scopes with a start date: only those
  -- with mail since then.
  with campaign_keys as (
    select distinct m.thread_key
    from public.messages m
    where v_scope = 'campaign'
      and m.workspace_id = p_workspace_id
      and (m.campaign_id is not null or m.campaign_lead_id is not null)
  ),
  recent_keys as (
    select distinct m.thread_key
    from public.messages m
    where v_scope <> 'campaign' and p_from is not null
      and m.workspace_id = p_workspace_id
      and m.received_at >= p_from
  ),
  msgs as (
    select x.*
    from campaign_keys k
    cross join lateral (
      select m.thread_key, m.id, m.direction, m.is_read, m.received_at, m.created_at,
             m.campaign_id, m.campaign_lead_id, m.lead_id, m.email_account_id, m.ai_confidence
      from public.messages m
      where m.workspace_id = p_workspace_id and m.thread_key = k.thread_key
        and (p_campaign_id is null or m.campaign_id = p_campaign_id)
        and (p_account_id is null or m.email_account_id = p_account_id)
      offset 0
    ) x
    union all
    select m.thread_key, m.id, m.direction, m.is_read, m.received_at, m.created_at,
           m.campaign_id, m.campaign_lead_id, m.lead_id, m.email_account_id, m.ai_confidence
    from recent_keys k
    join public.messages m on m.workspace_id = p_workspace_id and m.thread_key = k.thread_key
    where (p_campaign_id is null or m.campaign_id = p_campaign_id)
      and (p_account_id is null or m.email_account_id = p_account_id)
    union all
    select m.thread_key, m.id, m.direction, m.is_read, m.received_at, m.created_at,
           m.campaign_id, m.campaign_lead_id, m.lead_id, m.email_account_id, m.ai_confidence
    from public.messages m
    where v_scope <> 'campaign' and p_from is null
      and m.workspace_id = p_workspace_id
      and (p_campaign_id is null or m.campaign_id = p_campaign_id)
      and (p_account_id is null or m.email_account_id = p_account_id)
  ),
  threads as (
    select
      thread_key,
      count(*) as total_messages,
      count(*) filter (where direction = 'inbound' and is_read = false) as unread_count,
      (array_agg(id order by received_at desc, created_at desc))[1] as latest_id,
      (array_agg(received_at order by received_at desc, created_at desc))[1] as latest_at,
      (array_agg(direction order by received_at desc, created_at desc))[1] as latest_direction,
      (array_agg(email_account_id order by received_at desc, created_at desc))[1] as email_account_id,
      (array_agg(ai_confidence order by received_at desc, created_at desc))[1] as latest_confidence,
      (array_agg(id order by received_at desc, created_at desc) filter (where direction = 'inbound'))[1] as inbound_id,
      (array_agg(campaign_id order by received_at desc, created_at desc) filter (where campaign_id is not null))[1] as campaign_id,
      (array_agg(campaign_lead_id order by received_at desc, created_at desc) filter (where campaign_lead_id is not null))[1] as campaign_lead_id,
      (array_agg(lead_id order by received_at desc, created_at desc) filter (where lead_id is not null))[1] as lead_id
    from msgs
    group by thread_key
    having v_scope <> 'organic'
      or count(*) filter (where campaign_id is not null or campaign_lead_id is not null) = 0
  ),
  drafts as (
    select d.thread_key, max(d.confidence_score) as confidence
    from public.ai_reply_drafts d
    where d.workspace_id = p_workspace_id and d.status = 'pending'
    group by d.thread_key
  ),
  filtered as (
    select
      t.*,
      coalesce(cl.crm_status, uts.crm_status, 'lead') as crm_status,
      cl.assigned_to_user_id,
      (dr.thread_key is not null) as has_draft,
      dr.confidence as draft_confidence
    from threads t
    left join public.campaign_leads cl on cl.id = t.campaign_lead_id and cl.workspace_id = p_workspace_id
    left join public.unibox_thread_states uts
      on uts.workspace_id = p_workspace_id and uts.thread_key = t.thread_key
    left join public.leads ld on ld.id = t.lead_id and ld.workspace_id = p_workspace_id
    left join drafts dr on dr.thread_key = t.thread_key
    where (p_from is null or t.latest_at >= p_from)
      and (p_to is null or t.latest_at <= p_to)
      and (not coalesce(p_unread_only, false) or t.unread_count > 0)
      and (p_assigned_to_user_id is null or cl.assigned_to_user_id = p_assigned_to_user_id)
      and (v_crm is null or coalesce(cl.crm_status, uts.crm_status, 'lead') = v_crm)
      and (v_esp is null or coalesce(ld.esp_type, 'other') = v_esp)
      and (not coalesce(p_has_ai_draft, false) or dr.thread_key is not null)
      and (
        v_search is null
        or strpos(lower(coalesce(ld.email, '') || ' ' || coalesce(ld.first_name, '') || ' ' || coalesce(ld.last_name, '')), v_search) > 0
        or exists (
          select 1 from public.messages s
          where s.id = t.latest_id
            and (
              strpos(lower(coalesce(s.subject, '')), v_search) > 0
              or strpos(lower(coalesce(s.body_text, '')), v_search) > 0
              or strpos(lower(coalesce(s.from_email, '')), v_search) > 0
              or strpos(lower(coalesce(s.to_email, '')), v_search) > 0
            )
        )
      )
  ),
  flagged as (
    select
      f.*,
      (f.unread_count > 0 or f.has_draft or f.crm_status in ('interested', 'meeting_booked')) as needs_attention,
      (f.inbound_id is not null) as has_reply,
      (f.inbound_id is null and f.latest_direction = 'outbound') as sent_no_reply
    from filtered f
  ),
  counts as (
    select
      count(*) filter (where needs_attention) as needs_attention,
      count(*) filter (where has_reply) as replies,
      count(*) as all_threads,
      count(*) filter (where sent_no_reply) as sent_no_reply,
      count(*) filter (
        where case v_view
          when 'needs_attention' then needs_attention
          when 'replies' then has_reply
          when 'sent_no_reply' then sent_no_reply
          else true
        end
      ) as in_view
    from flagged
  ),
  page as (
    select sorted.*, row_number() over () as position
    from (
      select f.*
      from flagged f
      where case v_view
        when 'needs_attention' then f.needs_attention
        when 'replies' then f.has_reply
        when 'sent_no_reply' then f.sent_no_reply
        else true
      end
      order by
        case when v_sort = 'oldest' then f.latest_at end asc nulls last,
        case when v_sort = 'unread_first' then (case when f.unread_count > 0 then 0 else 1 end) end asc nulls last,
        case when v_sort = 'highest_confidence' then coalesce(f.draft_confidence, f.latest_confidence, -1) end desc nulls last,
        f.latest_at desc nulls last,
        f.thread_key
      limit v_limit offset v_offset
    ) sorted
  )
  select jsonb_build_object(
    'total', c.in_view,
    'view_counts', jsonb_build_object(
      'needs_attention', c.needs_attention,
      'replies', c.replies,
      'all', c.all_threads,
      'sent_no_reply', c.sent_no_reply
    ),
    -- Only worked out for an empty campaign list, so the screen can say there is other mail.
    'other_threads', case
      when v_scope = 'campaign' and v_offset = 0 and c.in_view = 0 then (
        select count(*) from (
          select m.thread_key from public.messages m
          where m.workspace_id = p_workspace_id
          group by m.thread_key
          having count(*) filter (where m.campaign_id is not null or m.campaign_lead_id is not null) = 0
        ) o
      )
    end,
    'rows', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'thread_key', p.thread_key,
          'total_messages', p.total_messages,
          'unread_count', p.unread_count,
          'crm_status', p.crm_status,
          'assigned_to_user_id', p.assigned_to_user_id,
          'has_ai_draft', p.has_draft,
          'draft_confidence', p.draft_confidence,
          'latest', (
            select jsonb_build_object(
              'id', m.id, 'direction', m.direction, 'from_email', m.from_email, 'to_email', m.to_email,
              'subject', m.subject, 'snippet', left(coalesce(m.body_text, ''), 180), 'received_at', m.received_at,
              'is_read', m.is_read, 'sent_by_name', m.sent_by_name, 'detected_intent', m.detected_intent,
              'ai_confidence', m.ai_confidence, 'urgency_score', m.urgency_score,
              'classifier_model', m.classifier_model, 'triaged_at', m.triaged_at
            )
            from public.messages m where m.id = p.latest_id
          ),
          'inbound', (
            select jsonb_build_object(
              'id', m.id, 'from_email', m.from_email, 'subject', m.subject,
              'snippet', left(coalesce(m.body_text, ''), 180), 'received_at', m.received_at, 'is_read', m.is_read
            )
            from public.messages m where m.id = p.inbound_id
          ),
          'lead', (
            select jsonb_build_object(
              'id', l.id, 'email', l.email, 'first_name', l.first_name, 'last_name', l.last_name,
              'company', l.company, 'esp_type', l.esp_type
            )
            from public.leads l where l.id = p.lead_id and l.workspace_id = p_workspace_id
          ),
          'campaign', (
            select jsonb_build_object('id', ca.id, 'name', ca.name, 'status', ca.status)
            from public.campaigns ca where ca.id = p.campaign_id and ca.workspace_id = p_workspace_id
          ),
          'account', (
            select jsonb_build_object(
              'id', a.id, 'email', a.email, 'display_name', a.display_name, 'provider', a.provider,
              'connection_status', a.connection_status, 'status', a.status
            )
            from public.email_accounts a where a.id = p.email_account_id and a.workspace_id = p_workspace_id
          ),
          'campaign_lead', (
            select jsonb_build_object(
              'id', x.id, 'crm_status', x.crm_status, 'crm_notes', x.crm_notes, 'status', x.status,
              'assigned_to_user_id', x.assigned_to_user_id
            )
            from public.campaign_leads x where x.id = p.campaign_lead_id and x.workspace_id = p_workspace_id
          )
        )
        order by p.position
      )
      from page p
    ), '[]'::jsonb)
  )
  into v_result
  from counts c;

  return v_result;
end;
$$;

create or replace function public.get_unibox_folder_counts(
  p_workspace_id uuid,
  p_user_id uuid default null,
  p_scope text default 'all'
)
returns table (
  total_threads bigint,
  unread_threads bigint,
  assigned_to_me bigint,
  crm_counts jsonb
)
language plpgsql
stable
security definer
set search_path = public
set plan_cache_mode = force_custom_plan
as $$
declare
  v_scope text := coalesce(nullif(lower(btrim(coalesce(p_scope, ''))), ''), 'all');
begin
  if auth.uid() is not null then
    if not exists (
      select 1 from public.workspaces w
      where w.id = p_workspace_id
        and (
          w.owner_id = auth.uid()
          or exists (select 1 from public.workspace_members wm where wm.workspace_id = w.id and wm.user_id = auth.uid())
        )
    ) then
      return;
    end if;
  end if;

  return query
  with campaign_keys as (
    select distinct m.thread_key
    from public.messages m
    where v_scope = 'campaign'
      and m.workspace_id = p_workspace_id
      and (m.campaign_id is not null or m.campaign_lead_id is not null)
  ),
  msgs as (
    select x.*
    from campaign_keys k
    cross join lateral (
      select m.thread_key, m.direction, m.is_read, m.received_at, m.created_at, m.campaign_id, m.campaign_lead_id
      from public.messages m
      where m.workspace_id = p_workspace_id and m.thread_key = k.thread_key
      offset 0
    ) x
    union all
    select m.thread_key, m.direction, m.is_read, m.received_at, m.created_at, m.campaign_id, m.campaign_lead_id
    from public.messages m
    where v_scope <> 'campaign' and m.workspace_id = p_workspace_id
  ),
  threads as (
    select
      thread_key,
      bool_or(direction = 'inbound' and is_read = false) as has_unread,
      (array_agg(campaign_lead_id order by received_at desc, created_at desc) filter (where campaign_lead_id is not null))[1] as campaign_lead_id
    from msgs
    group by thread_key
    having v_scope <> 'organic'
      or count(*) filter (where campaign_id is not null or campaign_lead_id is not null) = 0
  ),
  enriched as (
    select
      coalesce(t.has_unread, false) as has_unread,
      coalesce(cl.crm_status, uts.crm_status, 'lead') as crm_status,
      cl.assigned_to_user_id
    from threads t
    left join public.campaign_leads cl on cl.id = t.campaign_lead_id and cl.workspace_id = p_workspace_id
    left join public.unibox_thread_states uts on uts.workspace_id = p_workspace_id and uts.thread_key = t.thread_key
  ),
  crm_agg as (
    select e.crm_status, count(*)::bigint as cnt from enriched e group by e.crm_status
  )
  select
    (select count(*)::bigint from enriched),
    (select count(*)::bigint from enriched where has_unread),
    (select count(*)::bigint from enriched e where p_user_id is not null and e.assigned_to_user_id = p_user_id),
    coalesce((select jsonb_object_agg(a.crm_status, a.cnt) from crm_agg a), '{}'::jsonb);
end;
$$;

-- Server only, like the other internal functions (061).
revoke execute on function public.get_unibox_list(uuid, text, text, uuid, uuid, uuid, boolean, text, text, boolean, text, text, timestamptz, timestamptz, integer, integer)
  from public, anon, authenticated;
grant execute on function public.get_unibox_list(uuid, text, text, uuid, uuid, uuid, boolean, text, text, boolean, text, text, timestamptz, timestamptz, integer, integer)
  to service_role;
revoke execute on function public.get_unibox_folder_counts(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.get_unibox_folder_counts(uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
