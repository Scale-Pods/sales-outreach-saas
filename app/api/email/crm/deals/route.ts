import { shownPhone } from '@/lib/leads/shown-phone';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { orIlikeContains } from '@/lib/email/postgrest-filter';
import { fetchAllRows } from '@/lib/email/chunked-supabase';

import { CRM_DEAL_STAGES, type CrmDealStage, MAX_DEAL_VALUE_CENTS, summarizePipeline, winChancePercents } from '@/lib/email/crm-pipeline';
import { loadWinChances } from '@/lib/email/crm-win-chances';
import { crmSettings } from '@/lib/crm/auto-deal';
import { leadSearchFilter, matchingLeadIds, withDealFacts } from '@/lib/crm/server';
import { CRM_SCRIPT, DEAL_CHANNELS, dealChannel, dealTitle, phoneDigits, type DealChannel } from '@/lib/crm/shared';
import { clientStore } from '@/lib/outreach/store';
import { readPhone } from '@/lib/leads/phone';

export const dynamic = 'force-dynamic';


export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;

    const admin = createAdminClient();
    const stage = request.nextUrl.searchParams.get('stage')?.trim() || 'all';
    const search = request.nextUrl.searchParams.get('search')?.trim().toLowerCase() || '';
    const sort = request.nextUrl.searchParams.get('sort')?.trim() || 'newest';
    const includeExtras = request.nextUrl.searchParams.get('include') === 'all';

    // Owner: 'me', 'unassigned' or a teammate's user id. Campaign: a campaign id;
    // deals link to a campaign through the campaign lead they came from.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ownerParam = request.nextUrl.searchParams.get('owner')?.trim() || 'all';
    const campaignParam = request.nextUrl.searchParams.get('campaign')?.trim() || 'all';
    const campaignFilter = UUID_RE.test(campaignParam) ? campaignParam : null;
    const channelParam = request.nextUrl.searchParams.get('channel')?.trim() || 'all';
    const channelFilter = DEAL_CHANNELS.includes(channelParam as DealChannel) || channelParam === 'none' ? channelParam : null;

    // Deals are found by their own words, and by anything on the person's lead record (so a phone number works).
    const [searchLeadIds, columnsReady] = search
      ? await Promise.all([
          matchingLeadIds(admin, workspace.id, search),
          crmSettings(clientStore(admin), workspace.id).then((s) => s.ready),
        ])
      : [[] as string[], false];
    const searchFilter = search
      ? [
          orIlikeContains(['title', 'company', 'contact_name', 'contact_email'], search),
          searchLeadIds.length ? `lead_id.in.(${searchLeadIds.join(',')})` : '',
          columnsReady && phoneDigits(search) ? orIlikeContains(['contact_phone'], phoneDigits(search)!) : '',
        ].filter(Boolean).join(',')
      : '';

    const buildDealsQuery = () => {
    let dealsQuery = admin
      .from('crm_deals')
      .select(campaignFilter ? '*, campaign_leads!inner(campaign_id)' : '*')
      .eq('workspace_id', workspace.id);

    if (stage !== 'all' && CRM_DEAL_STAGES.includes(stage as CrmDealStage)) {
      dealsQuery = dealsQuery.eq('stage', stage);
    }
    if (ownerParam === 'me') {
      dealsQuery = dealsQuery.eq('owner_user_id', user.id);
    } else if (ownerParam === 'unassigned') {
      dealsQuery = dealsQuery.is('owner_user_id', null);
    } else if (UUID_RE.test(ownerParam)) {
      dealsQuery = dealsQuery.eq('owner_user_id', ownerParam);
    }
    if (campaignFilter) {
      dealsQuery = dealsQuery.eq('campaign_leads.campaign_id', campaignFilter);
    }

    if (sort === 'oldest') {
      dealsQuery = dealsQuery.order('updated_at', { ascending: true });
    } else if (sort === 'highest_value') {
      dealsQuery = dealsQuery.order('value_cents', { ascending: false }).order('updated_at', { ascending: false });
    } else if (sort === 'lowest_value') {
      dealsQuery = dealsQuery.order('value_cents', { ascending: true }).order('updated_at', { ascending: false });
    } else {
      dealsQuery = dealsQuery.order('updated_at', { ascending: false });
    }

    // Search in the database: filtering after .limit(500) only ever searched the
    // 500 most recent deals.
    if (searchFilter) {
      dealsQuery = dealsQuery.or(searchFilter);
    }

    return dealsQuery.order('id', { ascending: true });
    };

    // A channel is worked out per deal, so filtering by it has to read every deal, not the first 500.
    const readDeals = async () => {
      if (!channelFilter) return buildDealsQuery().limit(500);
      const all = await fetchAllRows(buildDealsQuery, { orderColumn: null, maxRows: 20_000 });
      return { data: all.rows, error: all.error };
    };

    const [winChances, dealsRes, allTasksRes, leadsRes, campaignsRes] = await Promise.all([
      loadWinChances(admin, workspace.id).catch(() => null),
      readDeals(),
      admin
        .from('crm_tasks')
        .select('id, deal_id, lead_id, title, due_at, completed, completed_at, created_at')
        .eq('workspace_id', workspace.id)
        .order('completed', { ascending: true })
        .order('due_at', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(250),
      includeExtras
        ? (() => {
            // a search looks through every contact, not only the newest 200
            let leadsQuery = admin
              .from('leads')
              .select(`
                id, email, first_name, last_name, company, job_title, phone, phone_e164,
                website, verification_status, esp_type, buyer_role, icp_fit_score, custom_variables, created_at,
                campaign_leads ( id, status, crm_status, assigned_to_user_id, updated_at, campaigns ( * ) )
              `)
              .eq('workspace_id', workspace.id);
            if (search) leadsQuery = leadsQuery.or(leadSearchFilter(search));
            return leadsQuery.order('created_at', { ascending: false }).limit(200);
          })()
        : Promise.resolve({ data: [] as any[] }),
      includeExtras
        ? admin
            .from('campaigns')
            .select('*')
            .eq('workspace_id', workspace.id)
            .order('created_at', { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    if (dealsRes.error) {
      return safeApiError(dealsRes.error, { service: 'crm:deals', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const openTasks = (allTasksRes.data || []).filter((t: any) => !t.completed);
    const openTaskCountByDeal = new Map<string, number>();
    for (const t of openTasks) {
      openTaskCountByDeal.set(t.deal_id, (openTaskCountByDeal.get(t.deal_id) || 0) + 1);
    }

    let deals = await withDealFacts(
      admin,
      workspace.id,
      (dealsRes.data || []).map(({ campaign_leads: _joined, ...d }: any) => ({
        ...d,
        value_cents: Number(d.value_cents || 0),
        open_tasks_count: openTaskCountByDeal.get(d.id) || 0,
      }))
    );
    if (channelFilter) {
      deals = deals.filter((d) => (d.channel ?? 'none') === channelFilter).slice(0, 500);
    }

    const dealById = new Map<string, any>(deals.map((d: any) => [d.id, d]));
    const tasks = (allTasksRes.data || []).map((t: any) => {
      const parentDeal = dealById.get(t.deal_id);
      return {
        ...t,
        deal_title: parentDeal?.title || 'Deal',
        contact_email: parentDeal?.contact_email || null,
        contact_phone: parentDeal?.contact_phone || null,
      };
    });

    const crmLeads = (leadsRes.data || []).map((l: any) => {
      const clList = (Array.isArray(l.campaign_leads) ? [...l.campaign_leads] : []).sort((a: any, b: any) =>
        String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
      );
      const campaigns = clList
        .map((c: any) => (Array.isArray(c.campaigns) ? c.campaigns[0] : c.campaigns))
        .filter(Boolean);
      const primaryCl = clList[0] || null;
      const campRaw = primaryCl?.campaigns
        ? Array.isArray(primaryCl.campaigns)
          ? primaryCl.campaigns[0]
          : primaryCl.campaigns
        : null;
      const customVars =
        l.custom_variables && typeof l.custom_variables === 'object' ? l.custom_variables : {};
      return {
        id: l.id,
        email: l.email,
        first_name: l.first_name,
        last_name: l.last_name,
        company: l.company,
        job_title: l.job_title,
        phone: shownPhone(l.phone_e164) ?? shownPhone(l.phone),
        campaign_names: campaigns.map((c: any) => c.name).filter(Boolean),
        channels: DEAL_CHANNELS.filter((ch) => campaigns.some((c: any) => dealChannel({}, c) === ch)),
        location: null,
        linkedin_url: customVars.linkedin_url || null,
        tags: Array.isArray(customVars.tags) ? customVars.tags : [],
        website: l.website,
        verification_status: l.verification_status || 'unknown',
        esp_type: l.esp_type || 'other',
        buyer_role: l.buyer_role || null,
        icp_fit_score: l.icp_fit_score !== null && l.icp_fit_score !== undefined ? Number(l.icp_fit_score) : null,
        assigned_to_user_id: primaryCl?.assigned_to_user_id || null,
        campaign_lead_id: primaryCl?.id || null,
        campaign_status: primaryCl?.status || null,
        crm_status: primaryCl?.crm_status || 'lead',
        campaign_name: campRaw?.name || null,
        created_at: l.created_at,
      };
    });

    const pipeline = summarizePipeline(deals as any[], winChances?.chances);
    const nowMs = Date.now();
    const overdueTasksCount = openTasks.filter(
      (t: any) => t.due_at && new Date(t.due_at).getTime() < nowMs
    ).length;

    return NextResponse.json({
      success: true,
      deals,
      tasks,
      crm_leads: crmLeads,
      campaign_options: (campaignsRes.data || []).map((c: any) => ({
        id: c.id,
        name: `${c.name || 'Untitled campaign'}${c.channel === 'whatsapp' ? ' (WhatsApp)' : ''}`,
      })),
      summary: {
        ...pipeline,
        open_tasks: openTasks.length,
        overdue_tasks: overdueTasksCount,
      },
      win_chances: winChances ? winChancePercents(winChances.chances) : undefined,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:deals', action: 'handler_error', fallbackMessage: 'Failed to load CRM deals', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;

    const admin = createAdminClient();
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { contact_name: 'Contact name' } }, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    // Mode A: Auto-import qualified campaign leads (interested, meeting_booked, meeting_completed, won)
    if (body.action === 'import_qualified_leads') {
      const qualifiedStatuses = ['interested', 'meeting_booked', 'meeting_completed', 'won'];
      const [{ data: campLeads, error: clErr }, { data: existingDeals }] = await Promise.all([
        admin
          .from('campaign_leads')
          .select('id, lead_id, crm_status, crm_notes, leads ( id, email, first_name, last_name, company, phone_e164 ), campaigns ( * )')
          .eq('workspace_id', workspace.id)
          .in('crm_status', qualifiedStatuses)
          .order('updated_at', { ascending: false })
          .limit(200),
        // Paged: with more than 1,000 deals a single select missed some, and the
        // import created duplicate deals for them.
        fetchAllRows(
          () => admin.from('crm_deals').select('id, lead_id, campaign_lead_id, contact_email').eq('workspace_id', workspace.id),
          { maxRows: 200_000 }
        ).then((r) => ({ data: r.rows })),
      ]);

      if (clErr) {
        return safeApiError(clErr, { service: 'crm:deals', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      const existingClIds = new Set((existingDeals || []).map((d: any) => d.campaign_lead_id).filter(Boolean));
      const existingEmails = new Set(
        (existingDeals || []).map((d: any) => (d.contact_email || '').toLowerCase()).filter(Boolean)
      );
      // one deal per lead, also for a person with a phone and no email
      const existingLeadIds = new Set((existingDeals || []).map((d: any) => d.lead_id).filter(Boolean));
      const columns = (await crmSettings(clientStore(admin), workspace.id)).ready;

      const clIds = (campLeads || []).map((c: any) => c.id).filter(Boolean);
      const threadKeyByClId = new Map<string, string>();
      if (clIds.length > 0) {
        const { data: msgThreads } = await admin
          .from('messages')
          .select('campaign_lead_id, thread_key')
          .eq('workspace_id', workspace.id)
          .in('campaign_lead_id', clIds)
          .not('thread_key', 'is', null)
          .order('received_at', { ascending: false });
        for (const m of msgThreads || []) {
          if (m.campaign_lead_id && m.thread_key && !threadKeyByClId.has(m.campaign_lead_id)) {
            threadKeyByClId.set(m.campaign_lead_id, m.thread_key);
          }
        }
      }

      const toInsert: any[] = [];
      for (const cl of campLeads || []) {
        const leadRaw = Array.isArray(cl.leads) ? cl.leads[0] : cl.leads;
        const email = (leadRaw?.email || '').trim().toLowerCase();
        if (existingClIds.has(cl.id) || (email && existingEmails.has(email)) || (cl.lead_id && existingLeadIds.has(cl.lead_id))) continue;
        if (email) existingEmails.add(email);
        if (cl.lead_id) existingLeadIds.add(cl.lead_id);

        const fullName = [leadRaw?.first_name, leadRaw?.last_name].filter(Boolean).join(' ').trim();
        const company = (leadRaw?.company || '').trim();
        const title = leadRaw ? dealTitle({ ...leadRaw, email }) : 'Qualified Lead';
        const campaign: any = Array.isArray((cl as any).campaigns) ? (cl as any).campaigns[0] : (cl as any).campaigns;

        toInsert.push({
          workspace_id: workspace.id,
          lead_id: cl.lead_id || null,
          campaign_lead_id: cl.id,
          thread_key: threadKeyByClId.get(cl.id) || null,
          title,
          company: company || null,
          contact_name: fullName || null,
          contact_email: email || null,
          stage: cl.crm_status || 'interested',
          value_cents: 0,
          owner_user_id: user.id,
          notes: cl.crm_notes || null,
          ...(columns ? { contact_phone: leadRaw?.phone_e164 || null, source_channel: dealChannel({}, campaign) } : {}),
        });
      }

      if (toInsert.length === 0) {
        return NextResponse.json({
          success: true,
          imported: 0,
          message: 'All qualified campaign leads are already in your CRM pipeline.',
        });
      }

      const { data: inserted, error: insErr } = await admin
        .from('crm_deals')
        .insert(toInsert)
        .select('id, title, stage');

      if (insErr) {
        return safeApiError(insErr, { service: 'crm:deals', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      if (inserted && inserted.length > 0) {
        await admin.from('crm_activities').insert(
          inserted.map((d: any) => ({
            workspace_id: workspace.id,
            deal_id: d.id,
            actor_user_id: user.id,
            activity_type: 'deal_created',
            summary: `Imported qualified lead into stage "${d.stage}"`,
          }))
        );
      }

      return NextResponse.json({
        success: true,
        imported: inserted?.length || 0,
        deals: inserted || [],
      });
    }

    // Mode B: Create a single CRM deal
    const title = String(body.title || '').trim();
    if (!title) {
      return NextResponse.json({ success: false, error: 'Deal title is required' }, { status: 400 });
    }

    const stage = CRM_DEAL_STAGES.includes(body.stage) ? body.stage : 'interested';
    const rawValueDollars = Number(body.value_dollars ?? 0);
    const valueCents = Number.isFinite(body.value_cents)
      ? Math.max(0, Math.round(Number(body.value_cents)))
      : Number.isFinite(rawValueDollars)
      ? Math.max(0, Math.round(rawValueDollars * 100))
      : 0;
    if (valueCents > MAX_DEAL_VALUE_CENTS) {
      return NextResponse.json(
        { success: false, error: 'Deal value must be 10,000,000,000 or less' },
        { status: 400 }
      );
    }

    const normalizedTitle = title.slice(0, 180);
    const contactEmailNormalized = body.contact_email
      ? String(body.contact_email).trim().toLowerCase()
      : null;

    let contactPhone: string | null = null;
    let leadId: string | null = body.lead_id || null;
    const phoneColumn = (await crmSettings(clientStore(admin), workspace.id)).ready;
    if (body.contact_phone && String(body.contact_phone).trim()) {
      const read = readPhone(String(body.contact_phone).slice(0, 50), 'IN');
      if (!read.ok) {
        return NextResponse.json(
          { success: false, error: 'That phone number doesn\'t look right. Add the country code, like +91 98450 12345.' },
          { status: 400 }
        );
      }
      contactPhone = read.e164;
      if (!leadId) {
        const { data: match } = await admin
          .from('leads')
          .select('id')
          .eq('workspace_id', workspace.id)
          .eq('phone_e164', contactPhone)
          .limit(2);
        if (match?.length === 1) leadId = match[0].id;
      }
      if (!phoneColumn && !leadId) {
        return NextResponse.json(
          { success: false, error: `To keep a phone number on a deal for someone who isn't a lead, run ${CRM_SCRIPT} in Supabase first.` },
          { status: 503 }
        );
      }
    }

    // Coalesce concurrent double-click submissions + 5-second sequential deduplication guard
    const inflightKey = `${workspace.id}:${normalizedTitle}:${contactEmailNormalized || ''}:${contactPhone || ''}:${stage}:${valueCents}`;
    const inflightMap: Map<string, Promise<{ deal: any; error?: string }>> =
      ((globalThis as any).__scalepods_deal_create_inflight__ ||= new Map());

    const existingPromise = inflightMap.get(inflightKey);
    if (existingPromise) {
      const sharedResult = await existingPromise;
      if (sharedResult.deal) {
        return NextResponse.json(
          { success: true, deal: sharedResult.deal, deduplicated: true },
          { status: 200 }
        );
      }
      return NextResponse.json(
        { success: false, error: sharedResult.error || 'Failed to create deal' },
        { status: 500 }
      );
    }

    const createTask = (async (): Promise<{ deal: any; error?: string; deduplicated?: boolean }> => {
      const fiveSecondsAgoIso = new Date(Date.now() - 5000).toISOString();
      let dupQuery = admin
        .from('crm_deals')
        .select('*')
        .eq('workspace_id', workspace.id)
        .eq('title', normalizedTitle)
        .eq('stage', stage)
        .eq('value_cents', valueCents)
        .gte('created_at', fiveSecondsAgoIso)
        .order('created_at', { ascending: false })
        .limit(1);
      dupQuery = contactEmailNormalized
        ? dupQuery.eq('contact_email', contactEmailNormalized)
        : dupQuery.is('contact_email', null);

      const { data: recentDuplicate } = await dupQuery.maybeSingle();
      if (recentDuplicate) {
        return { deal: recentDuplicate, deduplicated: true };
      }

      const { data: deal, error: insErr } = await admin
        .from('crm_deals')
        .insert({
          workspace_id: workspace.id,
          lead_id: leadId,
          campaign_lead_id: body.campaign_lead_id || null,
          ...(phoneColumn ? { contact_phone: contactPhone } : {}),
          thread_key: body.thread_key || null,
          title: normalizedTitle,
          company: body.company ? String(body.company).trim() : null,
          contact_name: body.contact_name ? String(body.contact_name).trim() : null,
          contact_email: contactEmailNormalized,
          stage,
          value_cents: valueCents,
          expected_close_date: body.expected_close_date || null,
          owner_user_id: body.owner_user_id || user.id,
          notes: typeof body.notes === 'string' ? body.notes : null,
        })
        .select()
        .single();

      if (insErr || !deal) {
        return { deal: null, error: insErr?.message || 'Failed to create deal' };
      }

      await admin.from('crm_activities').insert({
        workspace_id: workspace.id,
        deal_id: deal.id,
        actor_user_id: user.id,
        activity_type: 'deal_created',
        summary: `Created deal "${deal.title}" in stage "${deal.stage}"`,
      });

      return { deal, deduplicated: false };
    })();

    inflightMap.set(inflightKey, createTask);
    try {
      const result = await createTask;
      if (!result.deal) {
        return NextResponse.json(
          { success: false, error: result.error || 'Failed to create deal' },
          { status: 500 }
        );
      }
      return NextResponse.json(
        {
          success: true,
          deal: result.deal,
          ...(result.deduplicated ? { deduplicated: true } : {}),
        },
        { status: result.deduplicated ? 200 : 201 }
      );
    } finally {
      inflightMap.delete(inflightKey);
    }
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:deals', action: 'handler_error', fallbackMessage: 'Failed to create CRM deal', request });
  }
}
