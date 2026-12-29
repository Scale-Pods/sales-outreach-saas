/**
 * Workspace Plan Quotas & Limits Enforcement Engine
 * Auto-initializes quotas and auto-resets monthly cycle counters.
 */

import { createAdminClient } from './supabase/admin';
import { queryInChunks } from './chunked-supabase';
import { applySendCycle, assertCanAddInbox, getWorkspaceEntitlements } from './billing/quotas';
import { allowanceWindow, type CycleSubscription } from './billing/cycle';
import { SUBSCRIPTION_CYCLE_COLUMNS, isMissingFunction } from './billing/plan-credits';
import { formatQuotaLimit, getQuotaProgressPercent, isUnlimitedQuota } from './billing/format';

export interface WorkspaceQuotaRecord {
  workspace_id: string;
  plan_tier: 'free' | 'starter' | 'growth' | 'scale';
  max_email_accounts: number;
  max_active_leads: number;
  max_monthly_sends: number;
  monthly_sends_used: number;
  cycle_resets_at: string;
  updated_at: string;
}

export interface WorkspaceUsageSummary {
  plan_tier: string;
  cycle_resets_at: string;
  inboxes: {
    used: number;
    max: number;
    percent: number;
  };
  leads: {
    used: number;
    max: number;
    percent: number;
  };
  monthly_sends: {
    used: number;
    max: number;
    percent: number;
  };
}

/**
 * Gets or auto-initializes the workspace_quotas record for a workspace.
 * The monthly send counter starts again with the billing period (applySendCycle).
 */
export async function getWorkspaceQuota(workspaceId: string): Promise<WorkspaceQuotaRecord> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from('workspace_quotas')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to query workspace quota: ${error.message}`);
  }

  const { data: sub } = await admin
    .from('workspace_subscriptions')
    .select(SUBSCRIPTION_CYCLE_COLUMNS)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  // Auto-initialize if missing (idempotent upsert prevents concurrent initialization races)
  if (!data) {
    const { data: ws } = await admin.from('workspaces').select('created_at').eq('id', workspaceId).maybeSingle();
    const nextReset = allowanceWindow(sub as CycleSubscription | null, (ws as any)?.created_at).end.toISOString();
    const { error: upsertErr } = await admin
      .from('workspace_quotas')
      .upsert(
        {
          workspace_id: workspaceId,
          plan_tier: 'free',
          max_email_accounts: 5,
          max_active_leads: 1000,
          max_monthly_sends: 5000,
          monthly_sends_used: 0,
          cycle_resets_at: nextReset,
        },
        { onConflict: 'workspace_id', ignoreDuplicates: true }
      );

    if (upsertErr) {
      throw new Error(`Failed to initialize workspace quota: ${upsertErr.message}`);
    }

    const { data: created, error: refetchErr } = await admin
      .from('workspace_quotas')
      .select('*')
      .eq('workspace_id', workspaceId)
      .single();

    if (refetchErr || !created) {
      throw new Error(`Failed to load initialized workspace quota: ${refetchErr?.message || 'Not found'}`);
    }
    return created;
  }

  return applySendCycle(admin, workspaceId, sub as CycleSubscription | null, data as WorkspaceQuotaRecord);
}

/**
 * Verifies whether an additional email account can be connected under plan quotas.
 */
export async function checkCanAddEmailAccount(workspaceId: string): Promise<void> {
  await assertCanAddInbox(workspaceId);
}

export interface LeadQuotaStatus {
  current_leads: number;
  max_leads: number;
  remaining_leads: number;
  plan_tier: string;
}

export interface LeadQuotaPreviewResult extends LeadQuotaStatus {
  existing_leads: number;
  attempted_new_leads: number;
  existing_emails: string[];
  net_new_emails: string[];
}

export interface LeadQuotaEnforcementResult extends LeadQuotaPreviewResult {
  allowed: boolean;
  code?: 'LEAD_QUOTA_EXCEEDED';
  error?: string;
}

/**
 * Returns live workspace lead usage and remaining lead capacity.
 */
export async function getWorkspaceLeadQuotaStatus(workspaceId: string): Promise<LeadQuotaStatus> {
  const ent = await getWorkspaceEntitlements(workspaceId);
  const currentLeads = ent.usage.active_leads_used;
  const maxLeads = Number(ent.usage.active_leads_max || 0);
  const unlimited = isUnlimitedQuota(maxLeads);

  return {
    current_leads: currentLeads,
    max_leads: unlimited ? 999999 : Math.max(0, maxLeads),
    remaining_leads: unlimited ? 999999 : Math.max(0, maxLeads - currentLeads),
    plan_tier: ent.effective_plan.slug,
  };
}

/**
 * Deduplicates candidate emails against existing workspace leads so only net-new leads count against quota.
 */
export async function previewNetNewLeads(
  workspaceId: string,
  candidateEmails: string[]
): Promise<LeadQuotaPreviewResult> {
  const status = await getWorkspaceLeadQuotaStatus(workspaceId);
  const admin = createAdminClient();

  const uniqueEmails = Array.from(
    new Set(
      (candidateEmails || [])
        .map((e) => String(e || '').toLowerCase().trim())
        .filter((e) => e.includes('@'))
    )
  );

  const existingRows = await queryInChunks<{ email: string } | string, { email: string }>(
    uniqueEmails,
    async (chunk) => {
      const { data, error } = await admin
        .from('leads')
        .select('email')
        .eq('workspace_id', workspaceId)
        .in('email', chunk as string[]);
      if (error) throw new Error(error.message);
      return (data || []) as { email: string }[];
    },
    { chunkSize: 200, concurrency: 4 }
  );

  const existingSet = new Set<string>();
  for (const row of existingRows) {
    if (row.email) existingSet.add(String(row.email).toLowerCase().trim());
  }

  const existingEmails: string[] = [];
  const netNewEmails: string[] = [];
  for (const email of uniqueEmails) {
    if (existingSet.has(email)) existingEmails.push(email);
    else netNewEmails.push(email);
  }

  return {
    ...status,
    existing_leads: existingEmails.length,
    attempted_new_leads: netNewEmails.length,
    existing_emails: existingEmails,
    net_new_emails: netNewEmails,
  };
}

/**
 * Strictly enforces workspace lead quota before inserting net-new leads.
 */
export async function enforceLeadQuotaBeforeInsert(
  workspaceId: string,
  candidateEmails: string[]
): Promise<LeadQuotaEnforcementResult> {
  const preview = await previewNetNewLeads(workspaceId, candidateEmails);

  if (!isUnlimitedQuota(preview.max_leads) && preview.attempted_new_leads > preview.remaining_leads) {
    const errorMsg =
      preview.remaining_leads === 0
        ? `Workspace lead limit reached (${preview.current_leads.toLocaleString()} / ${formatQuotaLimit(preview.max_leads)}). Remove unused leads or upgrade your plan to import more.`
        : `This import contains ${preview.attempted_new_leads.toLocaleString()} new leads, but your workspace has ${preview.remaining_leads.toLocaleString()} lead slots remaining (${preview.current_leads.toLocaleString()} / ${formatQuotaLimit(preview.max_leads)} used).`;

    return {
      ...preview,
      allowed: false,
      code: 'LEAD_QUOTA_EXCEEDED',
      error: errorMsg,
    };
  }

  return {
    ...preview,
    allowed: true,
  };
}

/**
 * Verifies whether additional leads can be added or imported into the workspace.
 */
export async function checkCanEnrollLeads(workspaceId: string, additionalCount: number): Promise<void> {
  const status = await getWorkspaceLeadQuotaStatus(workspaceId);
  if (!isUnlimitedQuota(status.max_leads) && additionalCount > status.remaining_leads) {
    const err: any = new Error(
      `Plan quota reached: Adding ${additionalCount} leads exceeds your plan limit of ${formatQuotaLimit(status.max_leads)} active leads (${status.current_leads} currently stored).`
    );
    err.statusCode = 400;
    err.code = 'LEAD_QUOTA_EXCEEDED';
    err.quota = status;
    throw err;
  }
}

/**
 * Checks whether monthly sends allowance allows sending.
 */
export async function checkCanSendEmails(
  workspaceId: string,
  sendCount: number = 1
): Promise<{ allowed: boolean; remaining: number; limit: number; used: number }> {
  const quota = await getWorkspaceQuota(workspaceId);
  if (isUnlimitedQuota(quota.max_monthly_sends)) {
    return {
      allowed: true,
      remaining: 999999,
      limit: quota.max_monthly_sends,
      used: quota.monthly_sends_used,
    };
  }
  const remaining = Math.max(0, quota.max_monthly_sends - quota.monthly_sends_used);
  return {
    allowed: remaining >= sendCount,
    remaining,
    limit: quota.max_monthly_sends,
    used: quota.monthly_sends_used,
  };
}

/**
 * Atomically increments monthly sends count on successful delivery.
 */
export async function incrementMonthlySends(workspaceId: string, count: number = 1): Promise<void> {
  const admin = createAdminClient();
  const quota = await getWorkspaceQuota(workspaceId);
  const { error } = await admin.rpc('increment_monthly_sends', { p_workspace_id: workspaceId, p_count: count });
  if (!error) return;
  if (!isMissingFunction(error)) console.warn('[quotas] send count:', error.message);

  // Before migration 085.
  await admin
    .from('workspace_quotas')
    .update({
      monthly_sends_used: (quota.monthly_sends_used || 0) + count,
      updated_at: new Date().toISOString(),
    })
    .eq('workspace_id', workspaceId);
}

/**
 * Returns comprehensive usage summary against quotas for UI dashboards.
 */
export async function getWorkspaceUsageSummary(workspaceId: string): Promise<WorkspaceUsageSummary> {
  const quota = await getWorkspaceQuota(workspaceId);
  const admin = createAdminClient();

  const [inboxRes, leadRes] = await Promise.all([
    admin
      .from('email_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
    admin
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
  ]);

  const inboxesUsed = inboxRes.count || 0;
  const leadsUsed = leadRes.count || 0;
  const sendsUsed = quota.monthly_sends_used || 0;

  return {
    plan_tier: quota.plan_tier,
    cycle_resets_at: quota.cycle_resets_at,
    inboxes: {
      used: inboxesUsed,
      max: quota.max_email_accounts,
      percent: getQuotaProgressPercent(inboxesUsed, quota.max_email_accounts),
    },
    leads: {
      used: leadsUsed,
      max: quota.max_active_leads,
      percent: getQuotaProgressPercent(leadsUsed, quota.max_active_leads),
    },
    monthly_sends: {
      used: sendsUsed,
      max: quota.max_monthly_sends,
      percent: getQuotaProgressPercent(sendsUsed, quota.max_monthly_sends),
    },
  };
}
