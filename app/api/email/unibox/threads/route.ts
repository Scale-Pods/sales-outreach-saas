import { readRange } from "@/lib/date-range";
import { queryInChunks } from "@/lib/email/chunked-supabase";
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const searchParams = request.nextUrl.searchParams;

    const crmStatus = searchParams.get('crm_status') || searchParams.get('crmStatus');
    const campaignId = searchParams.get('campaign_id') || searchParams.get('campaignId');
    const accountId = searchParams.get('account_id') || searchParams.get('accountId');
    const unreadOnly =
      searchParams.get('unread_only') === 'true' || searchParams.get('unreadOnly') === 'true';
    const assignedToMe = searchParams.get('assignedToMe') === 'true';
    const search = searchParams.get('search')?.trim() || '';
    const rawScope = (searchParams.get('scope') || 'all').toLowerCase();
    const pScope =
      rawScope === 'campaign' || rawScope === 'organic' ? rawScope : 'all';
    const rawView = (searchParams.get('view') || 'all').toLowerCase();
    const pView = ['needs_attention', 'replies', 'all', 'sent_no_reply'].includes(rawView)
      ? rawView
      : 'all';
    const rawRangeParam = (searchParams.get('range') || searchParams.get('dateRange') || '30d').toLowerCase();
    const rawEsp = (searchParams.get('esp_type') || '').toLowerCase();
    const pEspType = rawEsp && rawEsp !== 'all' ? rawEsp : null;
    const pHasAiDraft = searchParams.get('has_ai_draft') === 'true';
    const rawSort = (searchParams.get('sort') || 'newest').toLowerCase();
    const pSort = ['newest', 'oldest', 'unread_first', 'highest_confidence'].includes(rawSort)
      ? rawSort
      : 'newest';

    const rawLimit = Number(searchParams.get('limit') || 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const rawCursor = searchParams.get('cursor');
    const rawOffset = Number(rawCursor ?? searchParams.get('offset') ?? 0);
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

    const pCampaignId = campaignId && campaignId !== 'all' ? campaignId : null;
    const pAccountId = accountId && accountId !== 'all' ? accountId : null;
    const pAssignedToUserId = assignedToMe ? user.id : null;
    const pCrmStatus = crmStatus && crmStatus !== 'all' ? crmStatus : null;

    const admin = createAdminClient();

    // Execute indexed DB-level thread page RPC (+ folder counts only on initial page) in parallel
    const [pageRes, countsRes, memberRowsRes] = await Promise.all([
      admin.rpc('get_unibox_threads_page', {
        p_workspace_id: workspace.id,
        p_campaign_id: pCampaignId,
        p_account_id: pAccountId,
        p_assigned_to_user_id: pAssignedToUserId,
        p_unread_only: unreadOnly,
        p_crm_status: pCrmStatus,
        p_search: search || null,
        p_limit: limit,
        p_offset: offset,
        p_scope: pScope,
        p_esp_type: pEspType,
        p_has_ai_draft: pHasAiDraft,
        p_sort: pSort,
      }),
      offset === 0
        ? admin.rpc('get_unibox_folder_counts', {
            p_workspace_id: workspace.id,
            p_user_id: user.id,
            p_scope: pScope,
          })
        : Promise.resolve({ data: null as any }),
      admin.from('workspace_members').select('user_id').eq('workspace_id', workspace.id),
    ]);

    if (pageRes.error) {
      console.error('get_unibox_threads_page error:', pageRes.error);
      return safeApiError(pageRes.error, { service: 'unibox:threads', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const pageRows = (pageRes.data || []) as Array<{
      thread_key: string;
      latest_message_id: string;
      latest_received_at: string;
      unread_count: number;
      total_messages: number;
      campaign_id: string | null;
      campaign_lead_id: string | null;
      lead_id: string | null;
      email_account_id: string | null;
      crm_status: string;
      assigned_to_user_id: string | null;
      total_threads: number;
    }>;

    const countRow = Array.isArray(countsRes.data) ? countsRes.data[0] : countsRes.data;
    const folderCounts = countRow
      ? {
          all: Number(countRow.total_threads || 0),
          unread: Number(countRow.unread_threads || 0),
          assigned_to_me: Number(countRow.assigned_to_me || 0),
          ...(countRow.crm_counts && typeof countRow.crm_counts === 'object'
            ? Object.fromEntries(
                Object.entries(countRow.crm_counts).map(([k, v]) => [k, Number(v || 0)])
              )
            : {}),
        }
      : { all: 0, unread: 0, assigned_to_me: 0 };

    const totalThreads =
      pageRows.length > 0
        ? Number(pageRows[0].total_threads || 0)
        : offset === 0 && !pCampaignId && !pAccountId && !pAssignedToUserId && !unreadOnly && !pCrmStatus && !search && !pEspType && !pHasAiDraft
        ? folderCounts.all
        : 0;

    if (pageRows.length === 0) {
      return NextResponse.json({
        success: true,
        threads: [],
        count: 0,
        total_threads: totalThreads,
        has_more: false,
        next_cursor: null,
        folder_counts: folderCounts,
        limit,
        offset,
      });
    }

    // Hydrate only the <= 100 threads returned on this page using 1 relational query + ai_reply_drafts
    const threadKeys = pageRows.map((r) => r.thread_key);
    const latestMsgIds = pageRows.map((r) => r.latest_message_id).filter(Boolean);

    const candidateUserIds = Array.from(
      new Set(
        [
          workspace.owner_id,
          ...(memberRowsRes.data || []).map((m: any) => m.user_id),
        ].filter(Boolean)
      )
    );

    const [latestMsgsRes, aiDraftsRes] = await Promise.all([
      latestMsgIds.length > 0
        ? admin
            .from('messages')
            .select(`
              id,
              thread_key,
              direction,
              from_email,
              to_email,
              subject,
              body_text,
              is_read,
              received_at,
              sent_by_name,
              detected_intent,
              ai_confidence,
              urgency_score,
              classifier_model,
              triaged_at,
              leads ( id, email, first_name, last_name, company, esp_type ),
              campaigns ( id, name, status ),
              email_accounts ( id, email, display_name, provider, connection_status, status ),
              campaign_leads ( id, crm_status, crm_notes, status, assigned_to_user_id )
            `)
            .in('id', latestMsgIds)
        : Promise.resolve({ data: [] as any[] }),
      admin
        .from('ai_reply_drafts')
        .select('thread_key, status, confidence_score')
        .eq('workspace_id', workspace.id)
        .eq('status', 'pending')
        .in('thread_key', threadKeys),
    ]);

    const msgMap = new Map<string, any>((latestMsgsRes.data || []).map((m: any) => [m.id, m]));
    const inboundLatestIds = new Set(
      (latestMsgsRes.data || []).filter((m: any) => m.direction === 'inbound').map((m: any) => m.id as string)
    );
    // Threads whose newest message is a reply already have their latest inbound message. For the
    // others, one light read (ids only) finds each thread's latest reply, then only those rows are
    // loaded. If that read is cut at the 1,000-row cap, the threads it missed are looked up one by one.
    const latestInboundRes = await (async () => {
      const wanted = pageRows.filter((r) => !inboundLatestIds.has(r.latest_message_id)).map((r) => r.thread_key);
      if (wanted.length === 0) return { data: [] as any[] };
      const inboundCols = 'id, thread_key, direction, from_email, to_email, subject, body_text, is_read, received_at';
      const { data: refs, error: refsErr } = await admin
        .from('messages')
        .select('id, thread_key')
        .eq('workspace_id', workspace.id)
        .eq('direction', 'inbound')
        .in('thread_key', wanted)
        .order('received_at', { ascending: false })
        .limit(1000);
      const latestIdByThread = new Map<string, string>();
      for (const r of refs || []) {
        if (!latestIdByThread.has(r.thread_key)) latestIdByThread.set(r.thread_key, r.id);
      }
      const cutShort = Boolean(refsErr) || (refs || []).length >= 1000;
      const missed = cutShort ? wanted.filter((k) => !latestIdByThread.has(k)) : [];
      const [found, looked] = await Promise.all([
        latestIdByThread.size > 0
          ? admin.from('messages').select(inboundCols).in('id', Array.from(latestIdByThread.values()))
          : Promise.resolve({ data: [] as any[] }),
        queryInChunks(
          missed,
          async ([threadKey]) => {
            const { data } = await admin
              .from('messages')
              .select(inboundCols)
              .eq('workspace_id', workspace.id)
              .eq('thread_key', threadKey)
              .eq('direction', 'inbound')
              .order('received_at', { ascending: false })
              .limit(1);
            return data || [];
          },
          { chunkSize: 1, concurrency: 8 }
        ),
      ]);
      return { data: [...(found.data || []), ...looked] as any[] };
    })();
    const latestInboundMap = new Map<string, any>();
    for (const m of latestMsgsRes.data || []) {
      if (m.direction === 'inbound' && m.thread_key) latestInboundMap.set(m.thread_key, m);
    }
    for (const im of latestInboundRes.data || []) {
      if (!latestInboundMap.has(im.thread_key)) {
        latestInboundMap.set(im.thread_key, im);
      }
    }

    const aiDraftMap = new Map<string, { has_ai_draft: boolean; ai_confidence: number | null }>();
    for (const d of aiDraftsRes.data || []) {
      const prev = aiDraftMap.get(d.thread_key);
      const score =
        d.confidence_score !== null && d.confidence_score !== undefined
          ? Number(d.confidence_score)
          : null;
      if (!prev || (score !== null && (prev.ai_confidence === null || score > prev.ai_confidence))) {
        aiDraftMap.set(d.thread_key, { has_ai_draft: true, ai_confidence: score });
      }
    }

    const assignedIdsNeeded = Array.from(
      new Set(
        pageRows
          .map((r) => r.assigned_to_user_id)
          .filter((id): id is string => Boolean(id) && candidateUserIds.includes(id))
      )
    );
    const resolvedUsersMap = await resolveWorkspaceUsers(assignedIdsNeeded);
    const memberProfileMap = new Map<string, { name: string; email: string }>();
    for (const [uid, info] of resolvedUsersMap.entries()) {
      memberProfileMap.set(uid, {
        name: info.full_name || info.email.split('@')[0] || 'Teammate',
        email: info.email,
      });
    }

    const formatted = pageRows
      .map((row) => {
        const msg = msgMap.get(row.latest_message_id);
        if (!msg) return null;

        const leadRaw = Array.isArray(msg.leads) ? msg.leads[0] : msg.leads;
        const campaignRaw = Array.isArray(msg.campaigns) ? msg.campaigns[0] : msg.campaigns;
        const accountRaw = Array.isArray(msg.email_accounts) ? msg.email_accounts[0] : msg.email_accounts;
        const clRaw = Array.isArray(msg.campaign_leads) ? msg.campaign_leads[0] : msg.campaign_leads;

        const leadObj = leadRaw
          ? {
              id: leadRaw.id,
              email: leadRaw.email,
              name:
                [leadRaw.first_name, leadRaw.last_name].filter(Boolean).join(' ') || leadRaw.email,
              first_name: leadRaw.first_name,
              last_name: leadRaw.last_name,
              company: leadRaw.company,
              esp_type: leadRaw.esp_type || 'other',
            }
          : {
              email: msg.direction === 'inbound' ? msg.from_email : msg.to_email,
              name: (msg.direction === 'inbound' ? msg.from_email : msg.to_email).split('@')[0],
              esp_type: 'other',
            };

        const assignedId = row.assigned_to_user_id || clRaw?.assigned_to_user_id || null;
        const assigneeMeta = assignedId ? memberProfileMap.get(assignedId) || null : null;
        const draftMeta = aiDraftMap.get(row.thread_key);
        const latestTriaged = msg.triaged_at || msg.detected_intent ? msg : null;
        const latestTriageConfidence =
          latestTriaged?.ai_confidence !== null && latestTriaged?.ai_confidence !== undefined
            ? Number(latestTriaged.ai_confidence)
            : null;

        const latestInbound = latestInboundMap.get(row.thread_key) || null;
        const crmStatusVal = clRaw?.crm_status || row.crm_status || 'lead';
        const hasAiDraftVal = Boolean(draftMeta?.has_ai_draft);

        return {
          thread_key: row.thread_key,
          threadKey: row.thread_key,
          has_inbound: Boolean(latestInbound),
          last_inbound_message: latestInbound
            ? {
                id: latestInbound.id,
                from_email: latestInbound.from_email,
                subject: latestInbound.subject,
                snippet: (latestInbound.body_text || '').substring(0, 180),
                received_at: latestInbound.received_at,
                is_read: latestInbound.is_read,
              }
            : null,
          latest_message: {
            id: msg.id,
            direction: msg.direction,
            from_email: msg.from_email,
            to_email: msg.to_email,
            subject: msg.subject,
            snippet: (msg.body_text || '').substring(0, 180),
            received_at: msg.received_at,
            is_read: msg.is_read,
            sent_by_name: msg.sent_by_name || null,
          },
          unread_count: Number(row.unread_count || 0),
          total_messages: Number(row.total_messages || 1),
          lead: leadObj,
          lead_status: clRaw?.status || null,
          campaign: campaignRaw || null,
          account: accountRaw || null,
          account_needs_reconnect: Boolean(
            accountRaw?.connection_status === 'needs_reconnect' ||
              accountRaw?.status === 'needs_reconnect'
          ),
          crm_status: crmStatusVal,
          crm_notes: clRaw?.crm_notes || null,
          assigned_to_user_id: assignedId,
          assigned_to_name: assigneeMeta?.name || null,
          assigned_to_email: assigneeMeta?.email || null,
          has_ai_draft: hasAiDraftVal,
          ai_confidence: draftMeta?.ai_confidence ?? latestTriageConfidence,
          detected_intent: latestTriaged?.detected_intent ?? null,
          urgency_score:
            latestTriaged?.urgency_score !== null && latestTriaged?.urgency_score !== undefined
              ? Number(latestTriaged.urgency_score)
              : null,
          classifier_model: latestTriaged?.classifier_model ?? null,
          triaged_at: latestTriaged?.triaged_at ?? null,
          is_active_campaign: campaignRaw?.status === 'active',
        };
      })
      .filter(Boolean);

    // Date range filtering: default 30d unless range=all or explicit from/to
    const hasExplicitRange = searchParams.has('from') || searchParams.has('to') || searchParams.has('days');
    const cutoffMs =
      rawRangeParam === 'all'
        ? null
        : rawRangeParam === '7d'
        ? Date.now() - 7 * 86_400_000
        : !hasExplicitRange || rawRangeParam === '30d'
        ? Date.now() - 30 * 86_400_000
        : null;
    const range = hasExplicitRange && rawRangeParam !== 'all' ? readRange(searchParams) : null;

    const dateFiltered = formatted.filter((t) => {
      const at = Date.parse(t!.latest_message.received_at || '');
      if (!at) return true;
      if (cutoffMs !== null) return at >= cutoffMs;
      if (range) {
        return (!range.from || at >= Date.parse(range.from)) && (!range.to || at <= Date.parse(range.to));
      }
      return true;
    });

    const viewCounts = {
      needs_attention: dateFiltered.filter(
        (t) =>
          t!.unread_count > 0 ||
          t!.has_ai_draft ||
          t!.crm_status === 'interested' ||
          t!.crm_status === 'meeting_booked'
      ).length,
      replies: dateFiltered.filter((t) => t!.has_inbound).length,
      all: dateFiltered.length,
      sent_no_reply: dateFiltered.filter(
        (t) => !t!.has_inbound && t!.latest_message.direction === 'outbound'
      ).length,
    };

    const visible = dateFiltered.filter((t) => {
      if (pView === 'needs_attention') {
        return (
          t!.unread_count > 0 ||
          t!.has_ai_draft ||
          t!.crm_status === 'interested' ||
          t!.crm_status === 'meeting_booked'
        );
      }
      if (pView === 'replies') return t!.has_inbound;
      if (pView === 'sent_no_reply') {
        return !t!.has_inbound && t!.latest_message.direction === 'outbound';
      }
      return true;
    });

    const pastRange =
      pSort === 'newest' && (cutoffMs !== null || Boolean(range?.from)) && dateFiltered.length < formatted.length;
    const shownTotal = pastRange ? offset + visible.length : totalThreads;
    const hasMore = !pastRange && offset + formatted.length < totalThreads;

    return NextResponse.json({
      success: true,
      threads: visible,
      count: visible.length,
      total_threads: shownTotal,
      has_more: hasMore,
      next_cursor: hasMore ? String(offset + formatted.length) : null,
      ...(offset === 0 ? { folder_counts: folderCounts, view_counts: viewCounts } : { view_counts: viewCounts }),
      limit,
      offset,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('GET /api/unibox/threads error:', err);
    return safeApiError(err, { service: 'unibox:threads', action: 'handler_error', fallbackMessage: 'Failed to fetch unibox threads', request });
  }
}
