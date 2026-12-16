import { readRange } from "@/lib/date-range";
import { orIlikeContains } from '@/lib/email/postgrest-filter';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforceLeadQuotaBeforeInsert, getWorkspaceLeadQuotaStatus } from '@/lib/email/quotas';
import { acquireLeadImportLock, releaseLeadImportLock, leadImportMayProceed, LEAD_IMPORT_BUSY_MESSAGE } from '@/lib/email/lead-import-lock';
import { findActiveSuppressions } from '@/lib/email/suppression';
import { MAX_CUSTOM_VARIABLES } from '@/lib/email/lead-importer';
import { mergeWithStoredLeads } from '@/lib/email/lead-merge';
import { fetchAllRows, queryInChunks, writeInChunks } from '@/lib/email/chunked-supabase';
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
    const { openedClIds, clickedClIds } = await loadCampaignLeadEngagement(supabase, pageClIds);

    const pageLookupKeys = Array.from(
      new Set(
        (rows || []).flatMap((l: any) => {
          const em = String(l.email || '').toLowerCase().trim();
          const dom = em.split('@')[1] || '';
          return dom ? [em, dom] : em ? [em] : [];
        })
      )
    );
    const activeSuppRows =
      pageLookupKeys.length > 0
        ? await findActiveSuppressions(supabase, workspace.id, pageLookupKeys)
        : [];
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
        phone: l.phone || '',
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

    const MAX_CUSTOM_VARS_BYTES = 8192;
    const submittedCustomKeys = new Set<string>();
    for (const item of rawLeads) {
      if (item && typeof item.custom_variables === 'object' && item.custom_variables) {
        if (Buffer.byteLength(JSON.stringify(item.custom_variables), 'utf8') > MAX_CUSTOM_VARS_BYTES) {
          return NextResponse.json(
            {
              success: false,
              error: 'Lead custom_variables exceeds 8 KB maximum serialized size limit.',
            },
            { status: 400 }
          );
        }
        for (const [k, val] of Object.entries(item.custom_variables)) {
          if (k) submittedCustomKeys.add(k);
          if (typeof val === 'string' && val.length > 500) {
            item.custom_variables[k] = `${val.slice(0, 497)}...`;
          }
        }
      }
    }
    if (submittedCustomKeys.size > MAX_CUSTOM_VARIABLES) {
      return NextResponse.json(
        {
          success: false,
          error: `Maximum of ${MAX_CUSTOM_VARIABLES} custom variables allowed per import (received ${submittedCustomKeys.size}).`,
        },
        { status: 400 }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const validLeadsMap = new Map<string, any>();
    let invalidCount = 0;

    for (const item of rawLeads) {
      const email = typeof item?.email === 'string' ? item.email.toLowerCase().trim() : '';
      if (!email || !emailRegex.test(email)) {
        invalidCount++;
        continue;
      }
      if (!validLeadsMap.has(email)) {
        validLeadsMap.set(email, {
          workspace_id: workspace.id,
          email,
          first_name: item.first_name?.trim() || null,
          last_name: item.last_name?.trim() || null,
          company: item.company?.trim() || null,
          phone: item.phone?.trim() || null,
          job_title: item.job_title?.trim() || null,
          website: item.website?.trim() || null,
          custom_fields:
            typeof item.custom_fields === 'object' && item.custom_fields ? item.custom_fields : {},
          custom_variables:
            typeof item.custom_variables === 'object' && item.custom_variables
              ? item.custom_variables
              : {},
        });
      }
    }

    const normalizedLeads = Array.from(validLeadsMap.values());
    if (normalizedLeads.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No valid email addresses found', invalid: invalidCount },
        { status: 400 }
      );
    }

    const lookupKeys = Array.from(
      new Set(
        normalizedLeads.flatMap((l) => {
          const domain = l.email.split('@')[1] || '';
          return domain ? [l.email, domain] : [l.email];
        })
      )
    );
    const blocklistRows = await queryInChunks(
      lookupKeys,
      async (chunk) => findActiveSuppressions(supabase, workspace.id, chunk),
      { chunkSize: 200, concurrency: 4 }
    );
    const blockedValues = new Set(
      blocklistRows.map((b: any) => String(b.value || '').toLowerCase().trim())
    );

    const nonBlockedLeads = normalizedLeads.filter((l) => {
      const domain = l.email.split('@')[1] || '';
      return !blockedValues.has(l.email) && !blockedValues.has(domain);
    });
    const blockedCount = normalizedLeads.length - nonBlockedLeads.length;

    // One import at a time per workspace, so two imports can't both use the same free slots.
    const importLock = await acquireLeadImportLock(workspace.id);
    if (!leadImportMayProceed(importLock)) {
      return NextResponse.json(
        { success: false, error: LEAD_IMPORT_BUSY_MESSAGE, code: 'LEAD_IMPORT_BUSY' },
        { status: 409 }
      );
    }
    let quotaCheck: Awaited<ReturnType<typeof enforceLeadQuotaBeforeInsert>>;
    let leadIds: string[] = [];
    try {
    quotaCheck = await enforceLeadQuotaBeforeInsert(
      workspace.id,
      nonBlockedLeads.map((l) => l.email)
    );
    if (!quotaCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: quotaCheck.error,
          code: 'LEAD_QUOTA_EXCEEDED',
          current_leads: quotaCheck.current_leads,
          max_leads: quotaCheck.max_leads,
          remaining_leads: quotaCheck.remaining_leads,
          attempted_new_leads: quotaCheck.attempted_new_leads,
        },
        { status: 400 }
      );
    }

    if (nonBlockedLeads.length > 0) {
      // Empty cells in the file must not blank out what's already stored.
      const rowsToWrite = await mergeWithStoredLeads(supabase, workspace.id, nonBlockedLeads);
      await writeInChunks(
        rowsToWrite,
        async (chunk) => {
          const { error: upsertErr } = await supabase.from('leads').upsert(chunk, {
            onConflict: 'workspace_id,email',
            ignoreDuplicates: false,
          });
          if (upsertErr) throw new Error(upsertErr.message);
        },
        { chunkSize: 500, concurrency: 2 }
      );

      const emailsList = nonBlockedLeads.map((l) => l.email);
      const allMatched = await queryInChunks(
        emailsList,
        async (chunk) => {
          const { data } = await supabase
            .from('leads')
            .select('id')
            .eq('workspace_id', workspace.id)
            .in('email', chunk);
          return (data || []) as Array<{ id: string }>;
        },
        { chunkSize: 200, concurrency: 4 }
      );
      leadIds = allMatched.map((r) => r.id);
    }
    } finally {
      await releaseLeadImportLock(importLock);
    }

    const updatedQuota = await getWorkspaceLeadQuotaStatus(workspace.id);

    return NextResponse.json({
      success: true,
      imported: quotaCheck.attempted_new_leads,
      duplicates: quotaCheck.existing_leads,
      blocked_dnc: blockedCount,
      suppressed_skipped: blockedCount,
      invalid: invalidCount,
      total_submitted: rawLeads.length,
      leadIds,
      quota: updatedQuota,
    });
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
