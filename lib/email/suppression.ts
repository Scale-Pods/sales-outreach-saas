import { escapeLikePattern } from './postgrest-filter';
import { dispatchWebhookEvent } from './supabase-webhooks';
import { recordAuditLog } from './audit-log';
import { noteContactEvent } from '@/lib/outreach/contact';
import { clientStore } from '@/lib/outreach/store';

export type SuppressionSource = 'one_click_header' | 'body_link' | 'manual' | 'import';

export interface ActiveSuppressionRow {
  id?: string;
  value: string;
  type: string;
  reason?: string | null;
  source?: SuppressionSource | null;
  campaign_id?: string | null;
  lead_id?: string | null;
  unsubscribed_at?: string | null;
  resubscribed_at?: string | null;
  created_at?: string | null;
}

function isMissingColumnError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  const missing = code === '42703' || msg.includes('resubscribed_at') || msg.includes('source');
  if (missing) {
    console.warn(
      '[suppression] Missing migration 047 column on global_blocklist — apply supabase/migrations/email/047_unsubscribe_and_suppression_metadata.sql cleanly.'
    );
  }
  return missing;
}

/**
 * Queries active suppression entries for the given workspace and email/domain lookup keys.
 * Entries with `resubscribed_at` set are NOT treated as suppressed.
 */
export async function findActiveSuppressions(
  supabaseClient: any,
  workspaceId: string,
  lookupValues: string[],
  /** strict: throw when the blocklist can't be read. Use it right before sending an email. */
  opts: { strict?: boolean } = {}
): Promise<ActiveSuppressionRow[]> {
  const cleanKeys = Array.from(
    new Set(
      lookupValues
        .map((v) => String(v || '').toLowerCase().trim())
        .filter(Boolean)
    )
  );
  if (cleanKeys.length === 0) return [];

  const res = await supabaseClient
    .from('global_blocklist')
    .select('id, value, type, reason, source, campaign_id, lead_id, unsubscribed_at, resubscribed_at, created_at')
    .eq('workspace_id', workspaceId)
    .is('resubscribed_at', null)
    .in('value', cleanKeys);

  if (res.error && isMissingColumnError(res.error)) {
    const legacyRes = await supabaseClient
      .from('global_blocklist')
      .select('id, value, type, reason, created_at')
      .eq('workspace_id', workspaceId)
      .in('value', cleanKeys);
    if (legacyRes.error && opts.strict) {
      throw new Error(`Could not check the blocklist: ${legacyRes.error.message}`);
    }
    return (legacyRes.data || []) as ActiveSuppressionRow[];
  }
  if (res.error && opts.strict) {
    throw new Error(`Could not check the blocklist: ${res.error.message}`);
  }

  return (res.data || []) as ActiveSuppressionRow[];
}

export async function isEmailSuppressed(
  supabaseClient: any,
  workspaceId: string,
  email: string,
  opts: { strict?: boolean } = {}
): Promise<ActiveSuppressionRow | null> {
  const clean = String(email || '').toLowerCase().trim();
  if (!clean) return null;
  const domain = clean.split('@')[1] || '';
  const hits = await findActiveSuppressions(
    supabaseClient,
    workspaceId,
    domain ? [clean, domain] : [clean],
    opts
  );
  return hits[0] || null;
}

/**
 * Pure helper for unit verification & pre-send filtering over an in-memory set of records.
 */
export function isRecordActivelySuppressed(
  row: { value?: string; resubscribed_at?: string | null } | null | undefined,
  email: string
): boolean {
  if (!row || !row.value) return false;
  if (row.resubscribed_at) return false;
  const cleanEmail = String(email || '').toLowerCase().trim();
  const cleanVal = String(row.value || '').toLowerCase().trim();
  const domain = cleanEmail.split('@')[1] || '';
  return cleanVal === cleanEmail || (Boolean(domain) && cleanVal === domain);
}

export async function recordWorkspaceUnsubscribe(
  admin: any,
  params: {
    workspaceId?: string | null;
    email?: string | null;
    campaignId?: string | null;
    leadId?: string | null;
    source: SuppressionSource;
  }
): Promise<{
  found: boolean;
  workspaceId: string | null;
  email: string | null;
  campaignName: string | null;
  suppressedCount: number;
}> {
  const nowIso = new Date().toISOString();
  let workspaceId = params.workspaceId ? String(params.workspaceId).trim() : null;
  let normalizedEmail = params.email ? String(params.email).toLowerCase().trim() : null;
  let resolvedCampaignId = params.campaignId ? String(params.campaignId).trim() : null;
  let resolvedLeadId = params.leadId ? String(params.leadId).trim() : null;
  let campaignName: string | null = null;

  // Resolve missing metadata from campaign_leads / leads if legacy v1 token was used
  if ((!workspaceId || !normalizedEmail) && resolvedLeadId) {
    let campLeadQuery = admin
      .from('campaign_leads')
      .select('id, workspace_id, campaign_id, lead_id, campaigns(name)')
      .eq('id', resolvedLeadId);
    if (resolvedCampaignId) {
      campLeadQuery = campLeadQuery.eq('campaign_id', resolvedCampaignId);
    }
    let campLeadRes = await campLeadQuery.maybeSingle();

    if (!campLeadRes.data && resolvedCampaignId) {
      campLeadRes = await admin
        .from('campaign_leads')
        .select('id, workspace_id, campaign_id, lead_id, campaigns(name)')
        .eq('lead_id', resolvedLeadId)
        .eq('campaign_id', resolvedCampaignId)
        .maybeSingle();
    }

    if (campLeadRes.data) {
      workspaceId = workspaceId || campLeadRes.data.workspace_id;
      resolvedCampaignId = resolvedCampaignId || campLeadRes.data.campaign_id;
      resolvedLeadId = campLeadRes.data.lead_id;
      campaignName = (campLeadRes.data.campaigns as any)?.name || null;
    }
  }

  if (workspaceId && resolvedCampaignId && !campaignName) {
    const { data: camp } = await admin
      .from('campaigns')
      .select('name')
      .eq('id', resolvedCampaignId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    campaignName = camp?.name || null;
  }

  if (!normalizedEmail && resolvedLeadId) {
    let leadQuery = admin.from('leads').select('id, workspace_id, email').eq('id', resolvedLeadId);
    if (workspaceId) leadQuery = leadQuery.eq('workspace_id', workspaceId);
    const { data: leadRow } = await leadQuery.maybeSingle();
    if (leadRow?.email) {
      normalizedEmail = String(leadRow.email).toLowerCase().trim();
      workspaceId = workspaceId || leadRow.workspace_id;
    }
  }

  if (!workspaceId || (!normalizedEmail && !resolvedLeadId)) {
    return {
      found: false,
      workspaceId: null,
      email: null,
      campaignName: null,
      suppressedCount: 0,
    };
  }

  // Collect all lead IDs in this workspace matching the email
  let workspaceLeadIds: string[] = resolvedLeadId ? [resolvedLeadId] : [];
  if (normalizedEmail) {
    const { data: matchingLeads } = await admin
      .from('leads')
      .select('id')
      .eq('workspace_id', workspaceId)
      .ilike('email', escapeLikePattern(normalizedEmail));
    if (matchingLeads && matchingLeads.length > 0) {
      workspaceLeadIds = Array.from(
        new Set([...workspaceLeadIds, ...matchingLeads.map((l: any) => l.id)])
      );
      if (!resolvedLeadId) {
        resolvedLeadId = matchingLeads[0].id;
      }
    }

    const blocklistReason =
      params.source === 'one_click_header' ? 'one_click_unsubscribe' : 'unsubscribed';

    const upsertRes = await admin.from('global_blocklist').upsert(
      {
        workspace_id: workspaceId,
        value: normalizedEmail,
        type: 'email',
        reason: blocklistReason,
        source: params.source,
        lead_id: resolvedLeadId,
        campaign_id: resolvedCampaignId,
        unsubscribed_at: nowIso,
        resubscribed_at: null,
      },
      { onConflict: 'workspace_id,value' }
    );

    if (upsertRes.error && isMissingColumnError(upsertRes.error)) {
      await admin.from('global_blocklist').upsert(
        {
          workspace_id: workspaceId,
          value: normalizedEmail,
          type: 'email',
          reason: blocklistReason,
        },
        { onConflict: 'workspace_id,value' }
      );
    } else if (upsertRes.error) {
      // Don't tell someone they are unsubscribed when nothing was saved.
      throw new Error(`Could not save the unsubscribe: ${upsertRes.error.message}`);
    }
  }

  // The person, not only this address: their WhatsApp campaigns and other records stop too.
  await noteContactEvent(clientStore(admin), {
    workspaceId,
    channel: 'email',
    kind: 'opt_out',
    email: normalizedEmail,
    leadId: resolvedLeadId,
    campaignId: resolvedCampaignId,
    at: nowIso,
  });

  // Suppress all pending/queued/active campaign enrollments for this email in the workspace
  let suppressedCount = 0;
  if (workspaceLeadIds.length > 0) {
    const { data: suppressedRows } = await admin
      .from('campaign_leads')
      .update({
        status: 'unsubscribed',
        crm_status: 'unsubscribe',
        unsubscribed_at: nowIso,
        next_send_at: null,
        dispatch_lock_until: null,
        last_error: 'suppressed: unsubscribed',
        updated_at: nowIso,
      })
      .eq('workspace_id', workspaceId)
      .in('lead_id', workspaceLeadIds)
      .select('id');

    suppressedCount = suppressedRows?.length || 0;
  }

  await recordAuditLog({
    workspaceId,
    action:
      params.source === 'one_click_header'
        ? 'compliance.one_click_unsubscribe'
        : 'compliance.body_link_unsubscribe',
    resourceType: 'lead',
    resourceId: resolvedLeadId || normalizedEmail || undefined,
    affectedCount: suppressedCount,
    metadata: {
      campaign_id: resolvedCampaignId,
      source: params.source,
      suppressed_campaign_leads: suppressedCount,
    },
  });

  try {
    await dispatchWebhookEvent(workspaceId, 'email.unsubscribed', {
      lead_id: resolvedLeadId,
      campaign_id: resolvedCampaignId,
      campaign_name: campaignName,
      source: params.source,
      suppressed_count: suppressedCount,
      timestamp: Date.now(),
    });
  } catch (e) {
    console.warn('Unsubscribe webhook failed:', e);
  }

  return {
    found: true,
    workspaceId,
    email: normalizedEmail,
    campaignName,
    suppressedCount,
  };
}

/**
 * Clears workspace suppression (`resubscribed_at = now()`) ONLY for unsubscribe records,
 * never hard bounces, spam complaints, or manual/domain blocks.
 * Deliberately does NOT auto-resume old paused/unsubscribed campaign_leads sequences.
 */
export async function recordWorkspaceResubscribe(
  admin: any,
  params: {
    workspaceId: string;
    email: string;
  }
): Promise<{ cleared: boolean; skippedNonUnsubscribe?: boolean }> {
  const cleanEmail = String(params.email || '').toLowerCase().trim();
  if (!params.workspaceId || !cleanEmail) {
    return { cleared: false };
  }
  const nowIso = new Date().toISOString();

  const upd = await admin
    .from('global_blocklist')
    .update({ resubscribed_at: nowIso })
    .eq('workspace_id', params.workspaceId)
    .eq('value', cleanEmail)
    .eq('type', 'email')
    .or('source.in.(one_click_header,body_link),reason.in.(unsubscribed,one_click_unsubscribe)')
    .select('id');

  if (upd.error && isMissingColumnError(upd.error)) {
    await admin
      .from('global_blocklist')
      .delete()
      .eq('workspace_id', params.workspaceId)
      .eq('value', cleanEmail)
      .eq('type', 'email')
      .in('reason', ['unsubscribed', 'one_click_unsubscribe']);
  } else if (!upd.data || upd.data.length === 0) {
    return { cleared: false, skippedNonUnsubscribe: true };
  }

  await recordAuditLog({
    workspaceId: params.workspaceId,
    action: 'compliance.resubscribe',
    resourceType: 'lead',
    resourceId: cleanEmail,
    metadata: { email: cleanEmail, resubscribed_at: nowIso },
  });

  return { cleared: true };
}
