import { createAdminClient } from '@/lib/email/supabase/admin';
import type { EmailSetupManualFlags, EmailSetupStatus } from './types';

const TTL_MS = 4_000;
const MAX_LEAD_PROBES = 50;
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  at: number;
  value: EmailSetupStatus;
}

const recentCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<EmailSetupStatus>>();

function pruneCacheIfNeeded() {
  while (recentCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = recentCache.keys().next().value;
    if (!oldestKey) break;
    recentCache.delete(oldestKey);
  }
}

function isDnsHealthy(dnsHealth: unknown): boolean {
  if (!dnsHealth || typeof dnsHealth !== 'object') return false;
  const d = dnsHealth as Record<string, unknown>;
  return Boolean(d.spf) && Boolean(d.dkim) && Boolean(d.dmarc);
}

function parseManualFlags(raw: unknown): EmailSetupManualFlags {
  if (!raw || typeof raw !== 'object') {
    return { dnsVerified: false, uniboxReviewed: false };
  }
  const obj = raw as Record<string, unknown>;
  return {
    dnsVerified: obj.dnsVerified === true,
    uniboxReviewed: obj.uniboxReviewed === true,
  };
}

export function clearEmailSetupStatusCache(workspaceId?: string) {
  if (workspaceId) {
    recentCache.delete(workspaceId);
  } else {
    recentCache.clear();
  }
}

async function computeEmailSetupStatus(workspaceId: string): Promise<EmailSetupStatus> {
  const admin = createAdminClient();

  const [
    inboxesRes,
    trackingRes,
    leadsRes,
    campaignLeadsRes,
    campaignsRes,
    stepsRes,
    outboundRes,
    inboundRes,
    agentsRes,
    settingsRes,
  ] = await Promise.all([
    admin
      .from('email_accounts')
      .select('id, is_active, connection_status, dns_health')
      .eq('workspace_id', workspaceId),
    admin
      .from('custom_tracking_domains')
      .select('id, status')
      .eq('workspace_id', workspaceId),
    admin
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
    // Only "are there any" matters here. Pulling every campaign_leads row was slow
    // on big workspaces and silently capped at 1000 rows by PostgREST.
    admin
      .from('campaign_leads')
      .select('id', { count: 'estimated', head: true })
      .eq('workspace_id', workspaceId),
    admin
      .from('campaigns')
      .select('id, status')
      .eq('workspace_id', workspaceId),
    admin
      .from('campaign_steps')
      .select('campaign_id')
      .eq('workspace_id', workspaceId),
    admin
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('direction', 'outbound'),
    admin
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('direction', 'inbound'),
    admin
      .from('workspace_agents')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
    admin
      .from('workspace_settings')
      .select('value')
      .eq('workspace_id', workspaceId)
      .eq('key', 'email.setup')
      .maybeSingle(),
  ]);

  const inboxes = Array.isArray(inboxesRes.data) ? inboxesRes.data : [];
  const activeInboxes = inboxes.filter(
    (i) => i.is_active !== false && i.connection_status !== 'needs_reconnect'
  );
  const needsAttentionInboxes = inboxes.filter(
    (i) => i.connection_status === 'needs_reconnect'
  );
  const dnsHealthyCount = inboxes.filter((i) => isDnsHealthy(i.dns_health)).length;

  const trackingDomains = Array.isArray(trackingRes.data) ? trackingRes.data : [];
  const verifiedTracking = trackingDomains.filter((d) => d.status === 'verified').length;

  const campaigns = Array.isArray(campaignsRes.data) ? campaignsRes.data : [];
  const steps = Array.isArray(stepsRes.data) ? stepsRes.data : [];
  const campaignIdsWithSteps = new Set(steps.map((s) => s.campaign_id).filter(Boolean));
  const emailCampaigns = campaigns.filter((c) => campaignIdsWithSteps.has(c.id));

  const campaignLeadsCount = campaignLeadsRes.count ?? 0;

  const activeInboxIds = new Set(activeInboxes.map((i) => i.id));
  const campaignIds = emailCampaigns.map((c) => c.id);
  let campaignIdsWithActiveInboxes = new Set<string>();

  if (campaignIds.length > 0 && activeInboxIds.size > 0) {
    const { data: campAccounts } = await admin
      .from('campaign_accounts')
      .select('campaign_id, email_account_id')
      .in('campaign_id', campaignIds);
    campaignIdsWithActiveInboxes = new Set(
      (campAccounts || [])
        .filter((row) => row.campaign_id && activeInboxIds.has(row.email_account_id))
        .map((row) => row.campaign_id)
    );
  }

  // Which campaigns (that already have inboxes) hold at least one lead.
  // One indexed limit(1) probe per campaign, capped, instead of reading every lead row.
  const campaignIdsWithLeads = new Set<string>();
  if (campaignLeadsCount > 0) {
    const probeIds = campaignIds
      .filter((id) => campaignIdsWithActiveInboxes.has(id))
      .slice(0, MAX_LEAD_PROBES);
    const probes = await Promise.all(
      probeIds.map((id) =>
        admin
          .from('campaign_leads')
          .select('campaign_id')
          .eq('workspace_id', workspaceId)
          .eq('campaign_id', id)
          .limit(1)
      )
    );
    probes.forEach((res, idx) => {
      if (Array.isArray(res.data) && res.data.length > 0) campaignIdsWithLeads.add(probeIds[idx]);
    });
  }

  const withInboxesCount = emailCampaigns.filter((c) =>
    campaignIdsWithActiveInboxes.has(c.id)
  ).length;
  const readyToLaunchCount = emailCampaigns.filter(
    (c) => campaignIdsWithActiveInboxes.has(c.id) && campaignIdsWithLeads.has(c.id)
  ).length;

  return {
    inboxes: {
      total: inboxes.length,
      active: activeInboxes.length,
      needsAttention: needsAttentionInboxes.length,
      dnsHealthyCount,
    },
    trackingDomains: {
      total: trackingDomains.length,
      verified: verifiedTracking,
    },
    leads: {
      total: leadsRes.count ?? 0,
      inCampaigns: campaignLeadsCount,
    },
    campaigns: {
      total: emailCampaigns.length || campaigns.length,
      withSteps: emailCampaigns.length,
      withInboxes: withInboxesCount,
      readyToLaunch: readyToLaunchCount,
      active: emailCampaigns.filter((c) => c.status === 'active').length,
    },
    messaging: {
      outboundSent: outboundRes.count ?? 0,
      inboundReplies: inboundRes.count ?? 0,
    },
    aiAgents: {
      configured: agentsRes.count ?? 0,
    },
    manualFlags: parseManualFlags(settingsRes.data?.value),
    checkedAt: new Date().toISOString(),
  };
}

export interface GetEmailSetupStatusOptions {
  fresh?: boolean;
  fetcher?: (workspaceId: string) => Promise<EmailSetupStatus>;
}

export async function getEmailSetupStatus(
  workspaceId: string,
  options: GetEmailSetupStatusOptions = {}
): Promise<EmailSetupStatus> {
  const { fresh = false, fetcher = computeEmailSetupStatus } = options;

  if (!fresh) {
    const cached = recentCache.get(workspaceId);
    if (cached && Date.now() - cached.at < TTL_MS) {
      return cached.value;
    }
  }

  const existingInflight = inflightRequests.get(workspaceId);
  if (existingInflight && !fresh) {
    return existingInflight;
  }

  const promise = fetcher(workspaceId)
    .then((value) => {
      pruneCacheIfNeeded();
      recentCache.set(workspaceId, { at: Date.now(), value });
      return value;
    })
    .finally(() => {
      if (inflightRequests.get(workspaceId) === promise) {
        inflightRequests.delete(workspaceId);
      }
    });

  inflightRequests.set(workspaceId, promise);
  return promise;
}
