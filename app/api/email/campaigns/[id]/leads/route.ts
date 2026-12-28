import { shownPhone } from '@/lib/leads/shown-phone';
import { mergeWithStoredLeads, upsertLeadRows } from '@/lib/email/lead-merge';
import { withLeadLocationFields } from '@/lib/email/lead-timezone';
import { stepOneNextSendAtForLead } from '@/lib/email/lead-schedule';
import { NextRequest, NextResponse } from 'next/server';
import { orIlikeContains } from '@/lib/email/postgrest-filter';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { enforceLeadQuotaBeforeInsert, getWorkspaceLeadQuotaStatus } from '@/lib/email/quotas';
import { acquireLeadImportLock, releaseLeadImportLock, leadImportMayProceed, LEAD_IMPORT_BUSY_MESSAGE } from '@/lib/email/lead-import-lock';
import { findActiveSuppressions } from '@/lib/email/suppression';
import { screenLeads } from '@/lib/outreach/screen';
import { clientStore } from '@/lib/outreach/store';
import { computeStepOneInitialNextSendAt } from '@/lib/email/scheduling';
import {
  autoMapImportHeaders,
  LOCATION_LEAD_FIELDS,
  MAX_CUSTOM_VARIABLES,
  parseDelimitedTextToTable,
} from '@/lib/email/lead-importer';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { mapWithConcurrency, scoreLeadProfile } from '@/lib/email/decision-engine';
import { queryInChunks, writeInChunks } from '@/lib/email/chunked-supabase';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import {BULK_IMPORT_MAX_JSON_BYTES, readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

function parseCsvLeads(csvText: string): any[] {
  const { headers, rows } = parseDelimitedTextToTable(csvText);
  if (headers.length === 0) return [];
  const colMap = autoMapImportHeaders(headers);
  let emailIdx = headers.findIndex((h) => colMap[h] === 'email');
  const firstIdx = headers.findIndex((h) => colMap[h] === 'first_name');
  const lastIdx = headers.findIndex((h) => colMap[h] === 'last_name');
  const compIdx = headers.findIndex((h) => colMap[h] === 'company');
  const phoneIdx = headers.findIndex((h) => colMap[h] === 'phone');
  const titleIdx = headers.findIndex((h) => colMap[h] === 'job_title');
  const webIdx = headers.findIndex((h) => colMap[h] === 'website');
  const locIdx = LOCATION_LEAD_FIELDS.map((f) => [f, headers.findIndex((h) => colMap[h] === f)] as const);

  const allRows = emailIdx === -1 && headers[0]?.includes('@') ? [headers, ...rows] : rows;
  if (emailIdx === -1 && headers[0]?.includes('@')) emailIdx = 0;

  const leads: any[] = [];
  for (const r of allRows) {
    const email = (emailIdx >= 0 ? r[emailIdx] : r[0] || '').toLowerCase().trim();
    if (!email || !email.includes('@')) continue;
    leads.push({
      email,
      first_name: firstIdx >= 0 ? r[firstIdx] || undefined : undefined,
      last_name: lastIdx >= 0 ? r[lastIdx] || undefined : undefined,
      company: compIdx >= 0 ? r[compIdx] || undefined : undefined,
      phone: phoneIdx >= 0 ? r[phoneIdx] || undefined : undefined,
      job_title: titleIdx >= 0 ? r[titleIdx] || undefined : undefined,
      website: webIdx >= 0 ? r[webIdx] || undefined : undefined,
      ...Object.fromEntries(locIdx.filter(([, i]) => i >= 0).map(([f, i]) => [f, r[i] || undefined])),
    });
  }
  return leads;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);

      if (user) {
        const workspace = await getActiveWorkspace(supabase, user);
        const { searchParams } = new URL(request.url);
        const status = searchParams.get('status');
        const search = searchParams.get('search')?.toLowerCase().trim();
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

        let query = supabase
          .from('campaign_leads')
            .select(`
              id,
              campaign_id,
              workspace_id,
              lead_id,
              status,
              crm_status,
              crm_notes,
              current_step_order,
              next_send_at,
              assigned_account_id,
              last_error,
              sent_at,
              replied_at,
              bounced_at,
              unsubscribed_at,
              created_at,
              leads!inner (
                id,
                email,
                first_name,
                last_name,
                company,
                phone,
                job_title,
                website,
                custom_fields,
                custom_variables,
                verification_status,
                esp_type,
                verified_at
              ),
              email_accounts (
                id,
                email,
                display_name,
                provider
              ),
              email_tracking_events (
                event_type,
                is_bot
              )
            `, { count: 'exact' })
            .eq('campaign_id', params.id)
            .eq('workspace_id', workspace.id)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(offset, offset + limit - 1);

          if (status && status !== 'all') {
            query = query.eq('status', status);
          }

          if (search) {
            query = query.or(
              orIlikeContains(['leads.email', 'leads.first_name', 'leads.last_name', 'leads.company'], search)
            );
          }

          const [
            { data: campaign },
            { data: rows, count: totalMatchedCount, error: leadsErr },
            totalCountRes,
            safeCountRes,
            interestedCountRes,
            bouncedCountRes,
            completedCountRes,
            reachedCountRes,
            quota,
          ] = await Promise.all([
            // Checks the campaign is in this workspace; every other read is limited to it as well.
            supabase
              .from('campaigns')
              .select('id, name')
              .eq('id', params.id)
              .eq('workspace_id', workspace.id)
              .single(),
            query,
            supabase
              .from('campaign_leads')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id),
            supabase
              .from('campaign_leads')
              .select('id, leads!inner(id)', { count: 'exact', head: true })
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id)
              .in('leads.verification_status', ['safe', 'valid']),
            supabase
              .from('campaign_leads')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id)
              .in('crm_status', ['interested', 'meeting_booked', 'meeting_completed', 'won']),
            supabase
              .from('campaign_leads')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id)
              .or('status.eq.bounced,bounced_at.not.is.null'),
            supabase
              .from('campaign_leads')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id)
              .eq('status', 'completed'),
            supabase
              .from('campaign_leads')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id)
              .or('sent_at.not.is.null,status.in.(sent,replied,bounced,unsubscribed,completed)'),
            getWorkspaceLeadQuotaStatus(workspace.id),
          ]);

          if (!campaign) {
            return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
          }

          if (!leadsErr) {
            const openedLeadIds = new Set<string>();
            const clickedLeadIds = new Set<string>();

            for (const r of rows || []) {
              const evs = Array.isArray((r as any).email_tracking_events)
                ? (r as any).email_tracking_events
                : [];
              for (const ev of evs) {
                if (ev.is_bot) continue;
                if (ev.event_type === 'open') openedLeadIds.add((r as any).id);
                if (ev.event_type === 'click') clickedLeadIds.add((r as any).id);
              }
            }

            const summary = {
              total: totalCountRes.count ?? 0,
              verified_safe: safeCountRes.count ?? 0,
              interested: interestedCountRes.count ?? 0,
              bounced: bouncedCountRes.count ?? 0,
              completed: completedCountRes.count ?? 0,
              reached_out: reachedCountRes.count ?? 0,
            };

            const pageLookupKeys = Array.from(
              new Set(
                (rows || []).flatMap((r: any) => {
                  const em = String(r.leads?.email || '').toLowerCase().trim();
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

            const formatted = (rows || []).map((r: any) => {
              const emailLower = String(r.leads?.email || '').toLowerCase().trim();
              const domLower = emailLower.split('@')[1] || '';
              const suppRow = activeSuppMap.get(emailLower) || activeSuppMap.get(domLower) || null;
              return {
                id: r.id,
                campaign_id: r.campaign_id,
                lead_id: r.lead_id,
                status: r.status,
                crm_status: r.crm_status || 'lead',
                crm_notes: r.crm_notes || '',
                current_step_order: r.current_step_order,
                next_send_at: r.next_send_at,
                assigned_account_id: r.assigned_account_id,
                assigned_account_email: r.email_accounts?.email || null,
                assigned_account_name: r.email_accounts?.display_name || null,
                last_error: r.last_error,
                sent_at: r.sent_at,
                replied_at: r.replied_at || null,
                unsubscribed_at: r.unsubscribed_at || suppRow?.unsubscribed_at || null,
                suppression_source:
                  suppRow?.source || (r.status === 'unsubscribed' ? 'manual' : null),
                opened: openedLeadIds.has(r.id),
                clicked: clickedLeadIds.has(r.id),
                replied: r.status === 'replied' || Boolean(r.replied_at),
                created_at: r.created_at,
                email: r.leads?.email,
                first_name: r.leads?.first_name || '',
                last_name: r.leads?.last_name || '',
                company: r.leads?.company || '',
                phone: shownPhone(r.leads?.phone) || '',
                job_title: r.leads?.job_title || '',
                website: r.leads?.website || '',
                custom_fields: r.leads?.custom_fields || {},
                custom_variables: r.leads?.custom_variables || {},
                verification_status: r.leads?.verification_status || 'unverified',
                esp_type: r.leads?.esp_type || 'other',
                verified_at: r.leads?.verified_at || null,
              };
            });

            const customVarKeySet = new Set<string>();
            for (const item of formatted) {
              if (item.custom_variables && typeof item.custom_variables === 'object') {
                Object.keys(item.custom_variables).forEach((k) => {
                  if (k) customVarKeySet.add(k);
                });
              }
            }

            const total = totalMatchedCount ?? formatted.length;
            const totalPages = Math.max(1, Math.ceil(total / limit));

            return NextResponse.json({
              success: true,
              campaign: { id: campaign.id, name: campaign.name },
              leads: formatted,
              summary,
              quota,
              custom_variable_keys: Array.from(customVarKeySet),
              count: formatted.length,
              total,
              pagination: {
                page,
                limit,
                offset,
                total,
                total_pages: totalPages,
                has_more: offset + formatted.length < total,
              },
            });
          }
      }

    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:leads', action: 'handler_error', fallbackMessage: 'Failed to get leads', request });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);

      if (user) {
        const workspace = await getActiveWorkspace(supabase, user);
        const rateLimited = await enforcePersistentRateLimit({
          namespace: 'campaign_leads_import',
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
        let leadsToInsert: any[] = [];

        if (Array.isArray(body.leads)) {
          leadsToInsert = body.leads;
        } else if (typeof body.csvText === 'string') {
          leadsToInsert = parseCsvLeads(body.csvText);
        } else {
          return NextResponse.json(
            { success: false, error: 'Expected "leads" array or "csvText" string in payload' },
            { status: 400 }
          );
        }

        const { data: campaign } = await supabase
          .from('campaigns')
          .select('*')
          .eq('id', params.id)
          .eq('workspace_id', workspace.id)
          .single();

        if (!campaign) {
          return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
        }

        // Enforce hard cap of MAX_CUSTOM_VARIABLES (10) distinct custom variable keys
        // and max 8 KB serialized JSON per lead custom_variables payload
        const MAX_CUSTOM_VARS_BYTES = 8192;
        const submittedCustomKeys = new Set<string>();
        for (const item of leadsToInsert) {
          if (item && typeof item.custom_variables === 'object' && item.custom_variables) {
            const rawSerialized = JSON.stringify(item.custom_variables);
            if (Buffer.byteLength(rawSerialized, 'utf8') > MAX_CUSTOM_VARS_BYTES) {
              return NextResponse.json(
                {
                  success: false,
                  error: 'Lead custom_variables exceeds 8 KB maximum serialized size limit.',
                },
                { status: 400 }
              );
            }
            for (const [k, val] of Object.entries(item.custom_variables)) {
              // a second and third number have their own places, next to the ten custom fields
              if (k && k !== 'phone_2' && k !== 'phone_3') submittedCustomKeys.add(k);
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

          for (const item of leadsToInsert) {
            const email = typeof item.email === 'string' ? item.email.toLowerCase().trim() : '';
            if (!email || !emailRegex.test(email)) {
              invalidCount++;
              continue;
            }

            if (!validLeadsMap.has(email)) {
              validLeadsMap.set(email, withLeadLocationFields({
                workspace_id: workspace.id,
                email,
                first_name: item.first_name?.trim() || null,
                last_name: item.last_name?.trim() || null,
                company: item.company?.trim() || null,
                phone: shownPhone(item.phone),
                job_title: item.job_title?.trim() || null,
                website: item.website?.trim() || null,
                custom_fields:
                  typeof item.custom_fields === 'object' && item.custom_fields
                    ? item.custom_fields
                    : {},
                custom_variables:
                  typeof item.custom_variables === 'object' && item.custom_variables
                    ? item.custom_variables
                    : {},
              }, item));
            }
          }

          const normalizedLeads = Array.from(validLeadsMap.values());
          if (normalizedLeads.length === 0) {
            return NextResponse.json(
              { success: false, error: 'No valid email addresses found', invalid: invalidCount },
              { status: 400 }
            );
          }

          // Check Global Blocklist (DNC) before enrolling (chunked <= 200 to prevent 414 URI Too Long)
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
          try {
          // Strictly enforce workspace net-new lead quota (already-stored leads don't consume new slots)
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
            // Upsert into leads directory in bounded 500-row batches
            // Empty cells in the file must not blank out what's already stored.
            const rowsToWrite = await mergeWithStoredLeads(supabase, workspace.id, nonBlockedLeads);
            await writeInChunks(
              rowsToWrite,
              async (chunk) => {
                await upsertLeadRows(supabase, chunk);
              },
              { chunkSize: 500, concurrency: 2 }
            );
          }
          } finally {
            await releaseLeadImportLock(importLock);
          }

          let imported = 0;
          if (nonBlockedLeads.length > 0) {

            // Fetch all lead IDs in chunks of 200 (zero 414 URI Too Long)
            const emailsList = nonBlockedLeads.map((l) => l.email);
            const leadColumnsForEnroll: string = campaign.send_in_lead_timezone === true ? '*' : 'id, email';
            const allMatchedLeads = await queryInChunks(
              emailsList,
              async (chunk) => {
                // Lead-timezone campaigns need each lead's location to schedule it.
                const { data } = await supabase
                  .from('leads')
                  .select(leadColumnsForEnroll)
                  .eq('workspace_id', workspace.id)
                  .in('email', chunk);
                return (data || []) as unknown as Array<{ id: string; email: string } & Record<string, any>>;
              },
              { chunkSize: 200, concurrency: 4 }
            );

            const leadIdMap = new Map<string, string>();
            const leadRowById = new Map<string, Record<string, any>>();
            for (const l of allMatchedLeads) {
              leadIdMap.set(l.email, l.id);
              leadRowById.set(l.id, l);
            }

            const { data: step1 } = await supabase
              .from('campaign_steps')
              .select('*')
              .eq('campaign_id', params.id)
              .eq('step_order', 1)
              .maybeSingle();

            const scheduleCampaign = {
              ...campaign,
              send_window_end: campaign.send_window_end || '18:00',
            };
            const enrollNow = new Date();
            const initialNextSendAt = computeStepOneInitialNextSendAt(step1, {
              timezone: campaign.timezone || 'Asia/Kolkata',
              send_days: campaign.send_days || ['mon', 'tue', 'wed', 'thu', 'fri'],
              send_window_start: campaign.send_window_start || '09:00',
              send_window_end: campaign.send_window_end || '18:00',
            }, enrollNow);
            const nextSendAtFor = (leadId: string) =>
              campaign.send_in_lead_timezone === true
                ? stepOneNextSendAtForLead(step1, scheduleCampaign, leadRowById.get(leadId), enrollNow)
                : initialNextSendAt;

            let skippedOtherCampaign = 0;
            let otherCampaignLeadIds = new Set<string>();

            if (campaign.skip_if_in_other_campaign) {
              const allLeadIds = Array.from(leadIdMap.values());
              if (allLeadIds.length > 0) {
                const existingOther = await queryInChunks(
                  allLeadIds,
                  async (chunk) => {
                    const { data } = await supabase
                      .from('campaign_leads')
                      .select('lead_id')
                      .eq('workspace_id', workspace.id)
                      .neq('campaign_id', params.id)
                      .in('lead_id', chunk)
                      .in('status', ['pending', 'queued', 'sent']);
                    return (data || []) as Array<{ lead_id: string }>;
                  },
                  { chunkSize: 200, concurrency: 4 }
                );

                otherCampaignLeadIds = new Set(existingOther.map((r) => r.lead_id));
              }
            }

            const enrollments = nonBlockedLeads
              .map((l) => {
                const leadId = leadIdMap.get(l.email);
                if (!leadId) return null;
                if (otherCampaignLeadIds.has(leadId)) {
                  skippedOtherCampaign++;
                  return null;
                }
                return {
                  workspace_id: workspace.id,
                  campaign_id: params.id,
                  lead_id: leadId,
                  status: 'pending',
                  current_step_order: 1,
                  next_send_at: nextSendAtFor(leadId),
                };
              })
              .filter(Boolean);

            if (enrollments.length > 0) {
              const perChunkCounts = await writeInChunks(
                enrollments as any[],
                async (chunk) => {
                  const { data: enrolled, error: enrollErr } = await supabase
                    .from('campaign_leads')
                    .upsert(chunk, {
                      onConflict: 'campaign_id,lead_id',
                      ignoreDuplicates: true,
                    })
                    .select('id');
                  if (enrollErr) throw new Error(enrollErr.message);
                  return enrolled?.length || 0;
                },
                { chunkSize: 500, concurrency: 2 }
              );
              imported = perChunkCounts.reduce((acc, n) => acc + n, 0);
            }

            const duplicates = Math.max(0, nonBlockedLeads.length - imported - skippedOtherCampaign);

            // a warning only: whether to write again to someone who replied is the person's call
            let alreadyReplied = 0;
            try {
              const screened = await screenLeads(clientStore(supabase), workspace.id, nonBlockedLeads.flatMap((l) => {
                const id = leadIdMap.get(l.email);
                return id && !otherCampaignLeadIds.has(id) ? [{ id, email: l.email }] : [];
              }));
              alreadyReplied = screened.replied.size;
            } catch (screenErr: any) {
              console.error('[campaign leads] replied check:', screenErr?.message);
            }

            // Background Lead Scoring (Slice 24): score up to 50 newly imported unscored leads cleanly
            const candidateIds = Array.from(leadIdMap.values()).slice(0, 50);
            if (candidateIds.length > 0 && imported > 0) {
              const adminClient = createAdminClient();
              void (async () => {
                try {
                  const { data: unscored } = await adminClient
                    .from('leads')
                    .select('id, email, first_name, last_name, job_title, company, website')
                    .eq('workspace_id', workspace.id)
                    .in('id', candidateIds)
                    .is('scored_at', null)
                    .limit(50);

                  if (unscored && unscored.length > 0) {
                    await mapWithConcurrency(unscored, 5, async (lead) => {
                      const res = await scoreLeadProfile({
                        workspaceId: workspace.id,
                        email: lead.email,
                        firstName: lead.first_name,
                        lastName: lead.last_name,
                        jobTitle: lead.job_title,
                        company: lead.company,
                        website: lead.website,
                      });
                      await adminClient
                        .from('leads')
                        .update({
                          buyer_role: res.buyer_role,
                          icp_fit_score: res.icp_fit_score,
                          scored_at: new Date().toISOString(),
                        })
                        .eq('id', lead.id)
                        .eq('workspace_id', workspace.id);
                    });
                  }
                } catch (scoreErr) {
                  console.warn('[campaign/leads] Background lead scoring skipped:', scoreErr);
                }
              })();
            }

            const updatedQuota = await getWorkspaceLeadQuotaStatus(workspace.id);

            void recordWorkspaceAuditLog({
              workspaceId: workspace.id,
              actorUserId: user.id,
              userName: user.email || null,
              activityType: 'leads.import',
              request,
              campaignId: campaign.id,
              details: {
                imported,
                duplicates,
                blocked_dnc: blockedCount,
                total_submitted: leadsToInsert.length,
              },
              affectedCount: imported,
            });

            return NextResponse.json({
              success: true,
              imported,
              duplicates,
              skipped_other_campaign: skippedOtherCampaign,
              blocked_dnc: blockedCount,
              suppressed_skipped: blockedCount,
              already_replied: alreadyReplied,
              invalid: invalidCount,
              total_submitted: leadsToInsert.length,
              leadIds: enrollments.map((e: any) => e.lead_id),
              quota: updatedQuota,
            });
          }

          return NextResponse.json({
            success: true,
            imported: 0,
            duplicates: 0,
            skipped_other_campaign: 0,
            blocked_dnc: blockedCount,
            suppressed_skipped: blockedCount,
            invalid: invalidCount,
            total_submitted: leadsToInsert.length,
            quota: await getWorkspaceLeadQuotaStatus(workspace.id),
          });
      }

    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  } catch (err: any) {
    return safeApiError(err, {
      service: 'campaigns:leads',
      action: 'import_leads',
      fallbackMessage: 'Failed to import leads.',
      status: err?.statusCode || 500,
      request,
    });
  }
}
