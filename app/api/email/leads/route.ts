import { shownPhone } from '@/lib/leads/shown-phone';
import { readRange } from "@/lib/date-range";
import { orIlikeContains } from '@/lib/email/postgrest-filter';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { getWorkspaceLeadQuotaStatus } from '@/lib/email/quotas';
import { importLeadsIntoWorkspace } from '@/lib/email/lead-import-core';
import { findActiveSuppressions } from '@/lib/email/suppression';
import { fetchAllRows, queryInChunks } from '@/lib/email/chunked-supabase';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { BULK_IMPORT_MAX_JSON_BYTES, readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.toLowerCase().trim() || '';
    const espType = searchParams.get('espType') || 'all';
    const verificationStatus = searchParams.get('verificationStatus') || 'all';
    const crmStatus = searchParams.get('crmStatus') || 'all';
    const listId = searchParams.get('listId') || 'all';
    // leads added in the selected period (default last 7 days)
    const range = readRange(searchParams);
    const dated = Boolean(range.from || range.to);
    const inRange = <Q extends { gte: (c: string, v: string) => Q; lte: (c: string, v: string) => Q }>(q: Q): Q => {
      if (range.from) q = q.gte('created_at', range.from);
      if (range.to) q = q.lte('created_at', range.to);
      return q;
    };

    const rawLimit = Number(searchParams.get('limit') || 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const rawPage = searchParams.get('page') ? Number(searchParams.get('page')) : NaN;
    const rawOffset = Number(searchParams.get('offset') || 0);
    const offset =
      Number.isFinite(rawPage) && rawPage >= 1
        ? (Math.floor(rawPage) - 1) * limit
        : Number.isFinite(rawOffset)
        ? Math.max(0, Math.floor(rawOffset))
        : 0;
    const page = Math.floor(offset / limit) + 1;

    let filterLeadIds: string[] | null = null;
    if (listId !== 'all') {
      // Paged: a single select stops at PostgREST's 1,000-row cap, so big lists
      // only ever showed their first 1,000 members.
      const { rows: members } = await fetchAllRows(
        () => supabase.from('lead_list_members').select('lead_id').eq('list_id', listId),
        { orderColumn: 'lead_id', maxRows: 200_000 }
      );
      filterLeadIds = (members || []).map((m: any) => m.lead_id).filter(Boolean);
      if (filterLeadIds.length === 0) {
        const quota = await getWorkspaceLeadQuotaStatus(workspace.id);
        return NextResponse.json({
          success: true,
          leads: [],
          total: 0,
          quota,
          pagination: { page, limit, offset, total: 0, total_pages: 1, has_more: false },
        });
      }
    }

    if (crmStatus !== 'all') {
      const { rows: clRows } = await fetchAllRows(
        () =>
          supabase
            .from('campaign_leads')
            .select('id, lead_id')
            .eq('workspace_id', workspace.id)
            .eq('crm_status', crmStatus),
        { maxRows: 200_000 }
      );
      const crmIds = new Set((clRows || []).map((r: any) => r.lead_id).filter(Boolean));
      if (crmStatus === 'unsubscribe') {
        const { rows: unsubLeads } = await fetchAllRows(
          () =>
            supabase
              .from('campaign_leads')
              .select('id, lead_id')
              .eq('workspace_id', workspace.id)
              .eq('status', 'unsubscribed'),
          { maxRows: 200_000 }
        );
        (unsubLeads || []).forEach((r: any) => r.lead_id && crmIds.add(r.lead_id));
      }
      filterLeadIds =
        filterLeadIds !== null
          ? filterLeadIds.filter((id) => crmIds.has(id))
          : Array.from(crmIds);
      if (filterLeadIds.length === 0) {
        const quota = await getWorkspaceLeadQuotaStatus(workspace.id);
        return NextResponse.json({
          success: true,
          leads: [],
          total: 0,
          quota,
          pagination: { page, limit, offset, total: 0, total_pages: 1, has_more: false },
        });
      }
    }

    const selectCols = `
        id,
        email,
        first_name,
        last_name,
        company,
        job_title,
        phone,
        website,
        esp_type,
        verification_status,
        buyer_role,
        icp_fit_score,
        scored_at,
        custom_variables,
        created_at,
        campaign_leads (
          id,
          campaign_id,
          status,
          crm_status,
          sent_at,
          replied_at,
          bounced_at,
          unsubscribed_at
        )
      `;

    let rows: any[] = [];
    let totalCount = 0;

    const safeWsPromise = supabase
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspace.id)
      .in('verification_status', ['safe', 'valid']);
    const quotaPromise = getWorkspaceLeadQuotaStatus(workspace.id);

    let safeWsRes: any;
    let quota: any;

    if (filterLeadIds && filterLeadIds.length > 200) {
      const [allMatching, sRes, qRes] = await Promise.all([
        queryInChunks(
          filterLeadIds,
          async (chunk) => {
            // Only the sort keys here; full rows are loaded for the visible page below.
            let q = supabase
              .from('leads')
              .select('id, created_at')
              .eq('workspace_id', workspace.id)
              .in('id', chunk);
            if (espType !== 'all') q = q.eq('esp_type', espType);
            if (verificationStatus !== 'all') q = q.eq('verification_status', verificationStatus);
            if (search) {
              q = q.or(orIlikeContains(['email', 'first_name', 'last_name', 'company'], search));
            }
            const { data } = await inRange(q as any);
            return ((data as any[]) || []) as any[];
          },
          { chunkSize: 200, concurrency: 4 }
        ),
        safeWsPromise,
        quotaPromise,
      ]);
      safeWsRes = sRes;
      quota = qRes;
      allMatching.sort((a, b) => {
        const tDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return tDiff !== 0 ? tDiff : String(b.id).localeCompare(String(a.id));
      });
      totalCount = allMatching.length;
      const pageIds = allMatching.slice(offset, offset + limit).map((r: any) => r.id);
      if (pageIds.length > 0) {
        const { data: pageRows, error: pageErr } = await supabase
          .from('leads')
          .select(selectCols)
          .eq('workspace_id', workspace.id)
          .in('id', pageIds);
        if (pageErr) {
          return safeApiError(pageErr, { service: 'leads', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
        }
        const byId = new Map(((pageRows as any[]) || []).map((r: any) => [r.id, r]));
        rows = pageIds.map((id) => byId.get(id)).filter(Boolean);
      } else {
        rows = [];
      }
    } else {
      const hasFilters =
        dated ||
        Boolean(filterLeadIds) ||
        espType !== 'all' ||
        verificationStatus !== 'all' ||
        Boolean(search);

      let query = supabase
        .from('leads')
        .select(selectCols, hasFilters ? { count: 'exact' } : undefined)
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1);

      if (filterLeadIds) {
        query = query.in('id', filterLeadIds);
      }
      if (espType !== 'all') {
        query = query.eq('esp_type', espType);
      }
      if (verificationStatus !== 'all') {
        query = query.eq('verification_status', verificationStatus);
      }
      if (search) {
        query = query.or(orIlikeContains(['email', 'first_name', 'last_name', 'company'], search));
      }

      query = inRange(query as any);

      const [leadsRes, sRes, qRes] = await Promise.all([query, safeWsPromise, quotaPromise]);
      if (leadsRes.error) {
        return safeApiError(leadsRes.error, { service: 'leads', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }
      safeWsRes = sRes;
      quota = qRes;
      rows = leadsRes.data || [];
      totalCount = hasFilters ? (leadsRes.count ?? rows.length) : (quota?.current_leads ?? rows.length);
    }

    // Opened/clicked flags for this page only, computed in Postgres (migration 054).
    const pageClIds: string[] = [];
    for (const l of rows || []) {
      const clList = Array.isArray((l as any).campaign_leads) ? (l as any).campaign_leads : [];
      for (const cl of clList) if (cl?.id) pageClIds.push(cl.id);
    }
    const pageLookupKeys = Array.from(
      new Set(
        (rows || []).flatMap((l: any) => {
          const em = String(l.email || '').toLowerCase().trim();
          const dom = em.split('@')[1] || '';
          return dom ? [em, dom] : em ? [em] : [];
        })
      )
    );
    const [{ openedClIds, clickedClIds }, activeSuppRows] = await Promise.all([
      loadCampaignLeadEngagement(supabase, pageClIds),
      pageLookupKeys.length > 0 ? findActiveSuppressions(supabase, workspace.id, pageLookupKeys) : [],
    ]);
    const activeSuppMap = new Map(
      activeSuppRows.map((s) => [String(s.value || '').toLowerCase().trim(), s])
    );

    const formatted = (rows || []).map((l: any) => {
      const clList = Array.isArray(l.campaign_leads) ? l.campaign_leads : [];
      const primaryCl = clList[0];
      const opened = clList.some((cl: any) => openedClIds.has(cl.id));
      const clicked = clList.some((cl: any) => clickedClIds.has(cl.id));
      const replied = clList.some((cl: any) => cl.status === 'replied' || Boolean(cl.replied_at));
      const bounced = clList.some((cl: any) => cl.status === 'bounced' || Boolean(cl.bounced_at));
      const completed = clList.some((cl: any) => cl.status === 'completed');
      const emailLower = String(l.email || '').toLowerCase().trim();
      const domainLower = emailLower.split('@')[1] || '';
      const suppRow = activeSuppMap.get(emailLower) || activeSuppMap.get(domainLower) || null;
      const unsubscribedCl = clList.find(
        (cl: any) => cl.status === 'unsubscribed' || cl.crm_status === 'unsubscribe' || Boolean(cl.unsubscribed_at)
      );
      const isUnsubscribed = Boolean(suppRow || unsubscribedCl);
      const reachedOut = clList.some(
        (cl: any) =>
          Boolean(cl.sent_at) ||
          ['sent', 'replied', 'bounced', 'unsubscribed', 'completed'].includes(cl.status)
      );
      return {
        id: l.id,
        email: l.email,
        first_name: l.first_name || '',
        last_name: l.last_name || '',
        company: l.company || '',
        job_title: l.job_title || '',
        phone: shownPhone(l.phone) || '',
        website: l.website || '',
        esp_type: l.esp_type || 'other',
        verification_status: l.verification_status || 'unverified',
        buyer_role: l.buyer_role || null,
        icp_fit_score:
          l.icp_fit_score !== null && l.icp_fit_score !== undefined
            ? Number(l.icp_fit_score)
            : null,
        scored_at: l.scored_at || null,
        crm_status: isUnsubscribed ? 'unsubscribe' : primaryCl?.crm_status || 'lead',
        campaign_status: primaryCl?.status || 'none',
        is_unsubscribed: isUnsubscribed,
        unsubscribed_at:
          suppRow?.unsubscribed_at || unsubscribedCl?.unsubscribed_at || null,
        suppression_source: suppRow?.source || (isUnsubscribed ? 'manual' : null),
        campaigns_count: clList.length,
        opened,
        clicked,
        replied,
        bounced,
        completed,
        reached_out: reachedOut,
        custom_variables: l.custom_variables || {},
        created_at: l.created_at,
      };
    });

    const summary = {
      total: dated ? totalCount : (quota?.current_leads ?? totalCount),
      verified_safe:
        safeWsRes.count ??
        formatted.filter((l) => l.verification_status === 'safe' || l.verification_status === 'valid').length,
      interested: formatted.filter((l) => ['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status)).length,
      bounced: formatted.filter((l) => l.bounced).length,
      completed: formatted.filter((l) => l.completed).length,
      reached_out: formatted.filter((l) => l.reached_out).length,
    };

    const totalPages = Math.max(1, Math.ceil(totalCount / limit));

    return NextResponse.json({
      success: true,
      leads: formatted,
      summary,
      quota,
      total: totalCount,
      pagination: {
        page,
        limit,
        offset,
        total: totalCount,
        total_pages: totalPages,
        has_more: offset + formatted.length < totalCount,
      },
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'leads', action: 'handler_error', fallbackMessage: 'Failed to fetch master leads', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'leads_bulk_import',
      limit: 10,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, {
      maxBytes: BULK_IMPORT_MAX_JSON_BYTES,
    });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const rawLeads = Array.isArray(body.leads) ? body.leads : null;
    if (!rawLeads) {
      return NextResponse.json(
        { success: false, error: 'Expected "leads" array in payload' },
        { status: 400 }
      );
    }

    const outcome = await importLeadsIntoWorkspace(supabase, workspace.id, rawLeads);
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'leads', action: 'handler_error', fallbackMessage: 'Failed to import leads', request });
  }
}

async function loadCampaignLeadEngagement(
  supabase: any,
  campaignLeadIds: string[]
): Promise<{ openedClIds: Set<string>; clickedClIds: Set<string> }> {
  const openedClIds = new Set<string>();
  const clickedClIds = new Set<string>();
  if (campaignLeadIds.length === 0) return { openedClIds, clickedClIds };

  const rpc = await supabase.rpc('campaign_lead_engagement', { p_campaign_lead_ids: campaignLeadIds });
  if (!rpc.error) {
    for (const r of (rpc.data || []) as any[]) {
      if (r.opened) openedClIds.add(r.campaign_lead_id);
      if (r.clicked) clickedClIds.add(r.campaign_lead_id);
    }
    return { openedClIds, clickedClIds };
  }

  // Migration 054 not applied yet: read the events (bounded per chunk).
  await queryInChunks(
    campaignLeadIds,
    async (chunk) => {
      const { data } = await supabase
        .from('email_tracking_events')
        .select('campaign_lead_id, event_type')
        .in('campaign_lead_id', chunk)
        .eq('is_bot', false)
        .in('event_type', ['open', 'click'])
        .limit(1000);
      for (const ev of (data || []) as any[]) {
        if (ev.event_type === 'open') openedClIds.add(ev.campaign_lead_id);
        if (ev.event_type === 'click') clickedClIds.add(ev.campaign_lead_id);
      }
      return [];
    },
    { chunkSize: 100, concurrency: 4 }
  );
  return { openedClIds, clickedClIds };
}
