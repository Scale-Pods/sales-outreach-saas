import crypto from 'crypto';
import { isMissingColumnError, withLeadLocationFields } from '@/lib/email/lead-timezone';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findActiveSuppressions } from '@/lib/email/suppression';
import { queryInChunks } from '@/lib/email/chunked-supabase';
import {
  apolloLeadGenProvider,
  buildApolloMatchPayload,
  mapApolloPersonToLead,
  pollApolloPhoneResult,
} from '@/lib/lead-gen/adapters/apollo';
import { expandHunterDomainContacts, hunterLeadGenProvider } from '@/lib/lead-gen/adapters/hunter';
import { mockLeadGenProvider } from '@/lib/lead-gen/adapters/mock';
import { mapProspeoResultToLead, prospeoLeadGenProvider } from '@/lib/lead-gen/adapters/prospeo';
import {
  FORAGER_EMAIL_WAIT_MS,
  foragerLeadGenProvider,
  revealForagerContact,
  type ForagerRevealResult,
} from '@/lib/lead-gen/adapters/forager';
import { mapPdlRecordToLead, pdlLeadGenProvider } from '@/lib/lead-gen/adapters/pdl';
import { sanitizeIcpFilters } from '@/lib/lead-gen/filter-resolver';
import { postFilterRejection } from '@/lib/lead-gen/post-filters';
import { mappedVariablesForLead, sanitizeFieldMap } from '@/lib/lead-gen/field-mapping';
import { resolveForagerAccountId, resolveLeadGenApiKey } from '@/lib/lead-gen/keys';
import { buildPreviewLinks } from '@/lib/lead-gen/preview-links';
import { asCleanString } from '@/lib/lead-gen/taxonomy';
import type {
  CanonicalIcpFilters,
  LeadGenFilters,
  LeadGenProvider,
  LeadGenProviderId,
  NormalizedLead,
  ProviderRunTelemetry,
  WaterfallDiscoveryResult,
} from '@/lib/lead-gen/types';

interface BreakerEntry {
  consecutiveFailures: number;
  openUntil: number;
}

export class LeadGenCircuitBreaker {
  private readonly state = new Map<string, BreakerEntry>();

  constructor(
    private readonly failureThreshold = 1,
    private readonly cooldownMs = 60_000,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  isOpen(providerId: string): boolean {
    const entry = this.state.get(providerId);
    if (!entry) return false;
    if (entry.openUntil > this.nowFn()) return true;
    this.state.delete(providerId);
    return false;
  }

  recordSuccess(providerId: string): void {
    this.state.delete(providerId);
  }

  recordThrottleOrQuota(providerId: string): boolean {
    const prev = this.state.get(providerId) || { consecutiveFailures: 0, openUntil: 0 };
    const nextCount = prev.consecutiveFailures + 1;
    const tripped = nextCount >= this.failureThreshold;
    this.state.set(providerId, {
      consecutiveFailures: nextCount,
      openUntil: tripped ? this.nowFn() + this.cooldownMs : 0,
    });
    return tripped;
  }
}

export const globalLeadGenCircuitBreaker = new LeadGenCircuitBreaker(1, 60_000);

const PROVIDER_REGISTRY: Record<LeadGenProviderId, LeadGenProvider> = {
  mock: mockLeadGenProvider,
  apollo: apolloLeadGenProvider,
  hunter: hunterLeadGenProvider,
  pdl: pdlLeadGenProvider,
  prospeo: prospeoLeadGenProvider,
  forager: foragerLeadGenProvider,
};

export interface LeadGenStore {
  persisted: boolean;
  loadExclusions(): Promise<{ existingEmails: Set<string>; blocklistedEmails: Set<string>; blocklistedDomains: Set<string> }>;
  /**
   * Optional: look up only the given candidates (saved leads, active blocklist).
   * Used instead of loading whole tables, which the database caps at 1,000 rows.
   */
  checkCandidates?(
    emails: string[],
    domains: string[]
  ): Promise<{ existingEmails: Set<string>; blocklistedEmails: Set<string>; blocklistedDomains: Set<string> }>;
  createJob(params: {
    createdBy?: string | null;
    icpFilters: LeadGenFilters;
    providerOrder: string[];
    targetCount: number;
  }): Promise<string>;
  recordProviderRun(jobId: string, run: ProviderRunTelemetry): Promise<void>;
  completeJob(
    jobId: string,
    stats: { status: 'completed' | 'partial' | 'failed' | 'stopped'; leadsFound: number; duplicatesSkipped: number }
  ): Promise<void>;
}

export function createMemoryLeadGenStore(exclusions?: {
  existingEmails?: string[];
  blocklistedEmails?: string[];
  blocklistedDomains?: string[];
}): LeadGenStore & { runs: ProviderRunTelemetry[]; jobs: Map<string, any> } {
  const runs: ProviderRunTelemetry[] = [];
  const jobs = new Map<string, any>();

  return {
    persisted: false,
    runs,
    jobs,
    async loadExclusions() {
      return {
        existingEmails: new Set((exclusions?.existingEmails || []).map((e) => e.trim().toLowerCase())),
        blocklistedEmails: new Set((exclusions?.blocklistedEmails || []).map((e) => e.trim().toLowerCase())),
        blocklistedDomains: new Set((exclusions?.blocklistedDomains || []).map((d) => d.trim().toLowerCase())),
      };
    },
    async createJob(params) {
      const id = crypto.randomUUID();
      jobs.set(id, { id, ...params, status: 'running' });
      return id;
    },
    async recordProviderRun(_jobId, run) {
      runs.push(run);
    },
    async completeJob(jobId, stats) {
      const prev = jobs.get(jobId) || {};
      jobs.set(jobId, { ...prev, ...stats });
    },
  };
}

export function createSupabaseLeadGenStore(
  supabase: SupabaseClient,
  workspaceId: string,
  tablesReady: boolean
): LeadGenStore {
  return {
    persisted: tablesReady,
    async loadExclusions() {
      // Nothing is loaded up front; checkCandidates looks up each batch instead.
      return { existingEmails: new Set<string>(), blocklistedEmails: new Set<string>(), blocklistedDomains: new Set<string>() };
    },

    async checkCandidates(emails, domains) {
      const cleanEmails = Array.from(new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean)));
      const cleanDomains = Array.from(new Set(domains.map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean)));
      const [existingRows, blockRows] = await Promise.all([
        queryInChunks(
          cleanEmails,
          async (chunk) => {
            const { data, error } = await supabase
              .from('leads')
              .select('email')
              .eq('workspace_id', workspaceId)
              .in('email', chunk);
            if (error) throw new Error(error.message);
            return data || [];
          },
          { chunkSize: 200, concurrency: 4 }
        ),
        queryInChunks(
          [...cleanEmails, ...cleanDomains],
          async (chunk) => findActiveSuppressions(supabase, workspaceId, chunk),
          { chunkSize: 200, concurrency: 4 }
        ),
      ]);

      const existingEmails = new Set<string>();
      for (const r of existingRows as any[]) {
        if (typeof r?.email === 'string' && r.email.trim()) existingEmails.add(r.email.trim().toLowerCase());
      }
      const blocklistedEmails = new Set<string>();
      const blocklistedDomains = new Set<string>();
      for (const b of blockRows as any[]) {
        const val = typeof b?.value === 'string' ? b.value.trim().toLowerCase() : '';
        if (!val) continue;
        if (val.includes('@') && !val.startsWith('@')) blocklistedEmails.add(val);
        else blocklistedDomains.add(val.replace(/^@/, ''));
      }
      return { existingEmails, blocklistedEmails, blocklistedDomains };
    },

    async createJob(params) {
      if (!tablesReady) return crypto.randomUUID();
      const { data, error } = await supabase
        .from('lead_gen_jobs')
        .insert({
          workspace_id: workspaceId,
          created_by: params.createdBy || null,
          icp_filters: params.icpFilters,
          provider_order: params.providerOrder,
          target_count: params.targetCount,
          status: 'running',
        })
        .select('id')
        .single();
      if (error || !data?.id) {
        return crypto.randomUUID();
      }
      return data.id;
    },

    async recordProviderRun(jobId, run) {
      if (!tablesReady) return;
      await supabase.from('lead_gen_provider_runs').insert({
        job_id: jobId,
        workspace_id: workspaceId,
        provider_id: run.provider_id,
        requested_count: run.requested_count,
        returned_count: run.returned_count,
        duplicates_skipped: run.duplicates_skipped,
        latency_ms: run.latency_ms,
        status: run.status,
        error_message: run.error_message || null,
      });
    },

    async completeJob(jobId, stats) {
      if (!tablesReady) return;
      await supabase
        .from('lead_gen_jobs')
        .update({
          status: stats.status,
          leads_found: stats.leadsFound,
          duplicates_skipped: stats.duplicatesSkipped,
        })
        .eq('id', jobId)
        .eq('workspace_id', workspaceId);
    },
  };
}

function normalizeLinkedIn(url?: string | null): string {
  if (!url) return '';
  return url.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
}

function normalizeNameDomainKey(fullName: string, domain: string): string {
  const n = fullName.trim().toLowerCase().replace(/\s+/g, ' ');
  const d = domain.trim().toLowerCase().replace(/^www\./, '');
  return n && d ? `${n}|${d}` : '';
}

function normalizeLead(raw: NormalizedLead, providerId: string): NormalizedLead | null {
  const email = (raw.email || '').trim().toLowerCase();
  const validEmail = email.includes('@') ? email : '';
  const domainFromEmail = validEmail ? validEmail.split('@')[1]?.toLowerCase() || '' : '';
  const domain = (raw.domain || domainFromEmail).trim().toLowerCase().replace(/^www\./, '');
  const first = (raw.first_name || '').trim();
  const last = (raw.last_name || '').trim();
  const full = (raw.full_name || `${first} ${last}`.trim() || validEmail).trim();

  if (!validEmail && !full && !raw.linkedin_url) return null;

  const scrubbedLocation = asCleanString(raw.location) || '';
  const scrubbedIndustry = asCleanString(raw.industry) || '';
  const scrubbedCompany = asCleanString(raw.company) || '';
  const scrubbedTitle = asCleanString(raw.title) || '';

  return {
    ...raw,
    id: raw.id || crypto.randomUUID(),
    first_name: first,
    last_name: last,
    full_name: full || 'Unknown',
    email: validEmail,
    domain,
    title: scrubbedTitle,
    company: scrubbedCompany,
    location: scrubbedLocation,
    industry: scrubbedIndustry,
    source_provider: raw.source_provider || providerId,
  };
}

export interface RunLeadGenWaterfallOptions {
  workspaceId: string;
  createdBy?: string | null;
  icpFilters: Omit<LeadGenFilters, 'limit'>;
  targetCount: number;
  providerOrder?: LeadGenProviderId[];
  providers?: LeadGenProvider[];
  byokOverrides?: Partial<Record<LeadGenProviderId, string | null | undefined>>;
  store?: LeadGenStore;
  circuitBreaker?: LeadGenCircuitBreaker;
  /** When aborted (e.g. the user pressed Stop and the request closed), no further providers are asked. */
  signal?: AbortSignal;
  /** Checked before each provider; true stops the search (paid searches use the job's stop flag). */
  shouldStop?: () => Promise<boolean>;
  /** Called after each provider with every lead found so far, so they can be stored as the search runs. */
  onProgress?: (p: { leads: NormalizedLead[]; providerId: string; run: ProviderRunTelemetry }) => Promise<void>;
  /** Resuming: the job already exists. */
  existingJobId?: string;
  /** Resuming: leads found before. They count toward the target and are never returned twice. */
  seedLeads?: NormalizedLead[];
  /**
   * People the screen already has from earlier batches. They are skipped before any reveal,
   * so a later batch never pays for them again. They don't count toward the target.
   */
  exclude?: SeenPeople;
  /**
   * Large runs: how many to ask a page-numbered provider for. Keeping it the same on every
   * batch keeps their pages lined up, even when the last batch needs fewer.
   */
  batchSize?: number;
}

export interface SeenPeople {
  emails?: string[];
  linkedin?: string[];
  nameDomain?: string[];
}

const PAGE_NUMBERED = new Set<string>(['apollo', 'prospeo', 'forager']);

export async function runLeadGenWaterfall(
  options: RunLeadGenWaterfallOptions
): Promise<WaterfallDiscoveryResult> {
  const targetCount = Math.min(200, Math.max(1, Math.floor(options.targetCount)));
  const providers: LeadGenProvider[] =
    options.providers ??
    (options.providerOrder || ['apollo', 'hunter', 'pdl']).map((id) => PROVIDER_REGISTRY[id]).filter(Boolean);

  const store = options.store ?? createMemoryLeadGenStore();
  const breaker = options.circuitBreaker ?? globalLeadGenCircuitBreaker;
  const canonicalFilters = sanitizeIcpFilters({ ...options.icpFilters, limit: targetCount });
  const previewLinks = buildPreviewLinks(canonicalFilters, 'all');

  const jobId = options.existingJobId || await store.createJob({
    createdBy: options.createdBy,
    icpFilters: (({ pdlScrollToken: _bookmark, ...rest }) => rest)(canonicalFilters) as CanonicalIcpFilters,
    providerOrder: providers.map((p) => p.id),
    targetCount,
  });

  const { existingEmails, blocklistedEmails, blocklistedDomains } = await store.loadExclusions();
  const seenEmails = new Set<string>();
  const seenLinkedIn = new Set<string>();
  const seenNameDomain = new Set<string>();
  const uniqueLeads: NormalizedLead[] = [];
  const providerRuns: ProviderRunTelemetry[] = [];
  let totalDuplicatesSkipped = 0;
  const nextCursors: { pdl?: string | null } = {};
  let stopped = false;

  for (const e of options.exclude?.emails || []) seenEmails.add(e.trim().toLowerCase());
  for (const li of options.exclude?.linkedin || []) seenLinkedIn.add(normalizeLinkedIn(li));
  for (const nd of options.exclude?.nameDomain || []) seenNameDomain.add(nd);

  for (const seed of options.seedLeads || []) {
    if (seed.email) seenEmails.add(seed.email.trim().toLowerCase());
    const li = normalizeLinkedIn(seed.linkedin_url);
    if (li) seenLinkedIn.add(li);
    const nd = normalizeNameDomainKey(seed.full_name || '', seed.domain || '');
    if (nd) seenNameDomain.add(nd);
    uniqueLeads.push(seed);
  }

  try {
    for (const provider of providers) {
      if (uniqueLeads.length >= targetCount) break;
      if (options.signal?.aborted) break;
      if (options.shouldStop && (await options.shouldStop().catch(() => false))) {
        stopped = true;
        break;
      }

      const needed = targetCount - uniqueLeads.length;

      // 0-Credit Preview Guard: PDL bills 1 credit per returned record even on Free plan search
      if (canonicalFilters.revealMode === 'preview' && provider.id === 'pdl') {
        const run: ProviderRunTelemetry = {
          provider_id: provider.id,
          requested_count: needed,
          returned_count: 0,
          accepted_count: 0,
          duplicates_skipped: 0,
          latency_ms: 0,
          status: 'skipped',
          error_message: 'Skipped in 0-credit preview (PDL bills 1 credit per returned record)',
        };
        providerRuns.push(run);
        await store.recordProviderRun(jobId, run);
        continue;
      }

      if (breaker.isOpen(provider.id)) {
        const run: ProviderRunTelemetry = {
          provider_id: provider.id,
          requested_count: needed,
          returned_count: 0,
          accepted_count: 0,
          duplicates_skipped: 0,
          latency_ms: 0,
          status: 'circuit_open',
          error_message: `Circuit breaker open for ${provider.id}`,
        };
        providerRuns.push(run);
        await store.recordProviderRun(jobId, run);
        continue;
      }

      const apiKey = resolveLeadGenApiKey(provider.id, options.byokOverrides);
      const startedAt = Date.now();
      const asked = options.batchSize && PAGE_NUMBERED.has(provider.id) ? Math.max(needed, options.batchSize) : needed;
      const res = await provider.searchLeads({ ...canonicalFilters, limit: asked }, apiKey);
      const latencyMs = Date.now() - startedAt;

      if (res.rawStatus === 429 || res.rateLimited || res.rawStatus === 402 || res.quotaExceeded) {
        breaker.recordThrottleOrQuota(provider.id);
        const run: ProviderRunTelemetry = {
          provider_id: provider.id,
          requested_count: needed,
          returned_count: 0,
          accepted_count: 0,
          duplicates_skipped: 0,
          latency_ms: latencyMs,
          status: 'rate_limited',
          error_message: res.error || `HTTP ${res.rawStatus}`,
        };
        providerRuns.push(run);
        await store.recordProviderRun(jobId, run);
        continue;
      }

      if (res.error && res.leads.length === 0) {
        const run: ProviderRunTelemetry = {
          provider_id: provider.id,
          requested_count: needed,
          returned_count: 0,
          accepted_count: 0,
          duplicates_skipped: 0,
          latency_ms: latencyMs,
          status: 'error',
          error_message: res.error,
        };
        providerRuns.push(run);
        await store.recordProviderRun(jobId, run);
        continue;
      }

      breaker.recordSuccess(provider.id);
      if (provider.id === 'pdl') nextCursors.pdl = res.nextCursor ?? null;
      let accepted = 0;
      let dupes = 0;
      let filteredOut = 0;

      if (store.checkCandidates && res.leads.length > 0) {
        const batchEmails: string[] = [];
        const batchDomains: string[] = [];
        for (const raw of res.leads) {
          const n = normalizeLead(raw, provider.id);
          if (n?.email) batchEmails.push(n.email);
          if (n?.domain) batchDomains.push(n.domain);
        }
        const hits = await store.checkCandidates(batchEmails, batchDomains);
        hits.existingEmails.forEach((e) => existingEmails.add(e));
        hits.blocklistedEmails.forEach((e) => blocklistedEmails.add(e));
        hits.blocklistedDomains.forEach((d) => blocklistedDomains.add(d));
      }

      for (const rawLead of res.leads) {
        if (uniqueLeads.length >= targetCount) break;
        const normalized = normalizeLead(rawLead, provider.id);
        if (!normalized) continue;

        // Filters no provider applies in its request (excluded keywords, has phone).
        if (postFilterRejection(normalized, canonicalFilters)) {
          filteredOut += 1;
          continue;
        }

        const liKey = normalizeLinkedIn(normalized.linkedin_url);
        const ndKey = normalizeNameDomainKey(normalized.full_name, normalized.domain);

        const isDuplicateOrBlocked =
          (normalized.email &&
            (seenEmails.has(normalized.email) ||
              existingEmails.has(normalized.email) ||
              blocklistedEmails.has(normalized.email))) ||
          (normalized.domain && blocklistedDomains.has(normalized.domain)) ||
          (liKey && seenLinkedIn.has(liKey)) ||
          (ndKey && seenNameDomain.has(ndKey));

        if (isDuplicateOrBlocked) {
          dupes += 1;
          totalDuplicatesSkipped += 1;
          continue;
        }

        if (normalized.email) seenEmails.add(normalized.email);
        if (liKey) seenLinkedIn.add(liKey);
        if (ndKey) seenNameDomain.add(ndKey);
        uniqueLeads.push(normalized);
        accepted += 1;
      }

      const runStatus = accepted >= needed ? 'success' : accepted > 0 ? 'partial' : 'skipped';
      const run: ProviderRunTelemetry = {
        provider_id: provider.id,
        requested_count: needed,
        returned_count: res.leads.length,
        accepted_count: accepted,
        duplicates_skipped: dupes,
        latency_ms: latencyMs,
        status: runStatus,
        error_message: res.error || null,
        total_available: res.totalAvailable ?? null,
        ...(res.billableSearches ? { billable_searches: res.billableSearches } : {}),
        adaptation_note:
          [res.adaptationNote, filteredOut > 0 ? `${filteredOut} left out by your excluded keywords or phone filter` : null]
            .filter(Boolean)
            .join(' · ') || null,
      };
      providerRuns.push(run);
      await store.recordProviderRun(jobId, run);
      if (options.onProgress) {
        await options.onProgress({ leads: uniqueLeads.slice(), providerId: provider.id, run }).catch(() => {});
      }
    }

    const finalStatus: 'completed' | 'partial' | 'failed' | 'stopped' =
      uniqueLeads.length >= targetCount
        ? 'completed'
        : stopped
        ? 'stopped'
        : uniqueLeads.length > 0
        ? 'partial'
        : providerRuns.some((r) => r.status === 'error' || r.status === 'rate_limited')
        ? 'failed'
        : 'partial';

    await store.completeJob(jobId, {
      status: finalStatus,
      leadsFound: uniqueLeads.length,
      duplicatesSkipped: totalDuplicatesSkipped,
    });

    return {
      job_id: jobId,
      persisted: store.persisted,
      status: finalStatus,
      target_count: targetCount,
      leads_found: uniqueLeads.length,
      duplicates_skipped: totalDuplicatesSkipped,
      leads: uniqueLeads,
      provider_runs: providerRuns,
      sanitized_filters: canonicalFilters,
      preview_links: previewLinks,
      next_cursors: nextCursors,
    };
  } catch (err) {
    await store
      .completeJob(jobId, {
        status: 'failed',
        leadsFound: uniqueLeads.length,
        duplicatesSkipped: totalDuplicatesSkipped,
      })
      .catch(() => {});
    throw err;
  }
}

function buildSyntheticPreviewEmail(lead: NormalizedLead): string {
  const seed = `${lead.source_provider}|${lead.full_name}|${lead.domain}|${lead.linkedin_url || ''}`;
  const hash = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 10);
  const host = lead.domain && lead.domain.includes('.') ? lead.domain : 'preview.scalepods.internal';
  return `preview+${hash}@${host}`;
}

export async function saveDiscoveredLeads(params: {
  supabase: SupabaseClient;
  workspaceId: string;
  jobId?: string | null;
  leads: NormalizedLead[];
  campaignId?: string | null;
  listTag?: string | null;
  /** Campaign {{variable}} name -> Lead Discovery field, added to custom_variables. */
  fieldMap?: Record<string, string> | null;
  /** New leads the workspace's plan still has room for. Leads past it are not saved. */
  maxNewLeads?: number | null;
}): Promise<{
  savedCount: number;
  /** New leads left out because the plan's lead limit was reached. */
  skippedLimitCount: number;
  enrolledCount: number;
  skippedPreviewCount: number;
  blockedCount: number;
  skippedOtherCampaignCount: number;
  leadIds: string[];
}> {
  const { supabase, workspaceId, jobId, leads, campaignId, listTag } = params;
  const fieldMap = sanitizeFieldMap(params.fieldMap);
  const hasFieldMap = Object.keys(fieldMap).length > 0;
  if (leads.length === 0) {
    return { savedCount: 0, skippedLimitCount: 0, enrolledCount: 0, skippedPreviewCount: 0, blockedCount: 0, skippedOtherCampaignCount: 0, leadIds: [] };
  }

  const normalizedForDb = leads.map((l) => {
    const hasRealEmail = Boolean(l.email && l.email.includes('@') && !l.email.startsWith('preview+'));
    const dbEmail = hasRealEmail ? l.email.trim().toLowerCase() : buildSyntheticPreviewEmail(l);
    return { lead: l, hasRealEmail, dbEmail };
  });

  const allDbEmails = Array.from(new Set(normalizedForDb.map((x) => x.dbEmail)));
  const { data: existing } = await supabase
    .from('leads')
    .select(hasFieldMap ? 'id, email, custom_variables' : 'id, email')
    .eq('workspace_id', workspaceId)
    .in('email', allDbEmails);

  const existingByEmail = new Map<string, string>();
  const existingVarsById = new Map<string, Record<string, any>>();
  for (const row of (existing || []) as any[]) {
    if (row?.email && row?.id) {
      existingByEmail.set(String(row.email).toLowerCase(), String(row.id));
      if (hasFieldMap) {
        existingVarsById.set(
          String(row.id),
          row.custom_variables && typeof row.custom_variables === 'object' ? row.custom_variables : {}
        );
      }
    }
  }

  // Leads already saved: fill the mapped variables they don't have yet (never overwrite).
  if (hasFieldMap && existingVarsById.size > 0) {
    const updates: Array<{ id: string; custom_variables: Record<string, any> }> = [];
    for (const x of normalizedForDb) {
      const id = existingByEmail.get(x.dbEmail);
      const current = id ? existingVarsById.get(id) : undefined;
      if (!id || !current) continue;
      const additions = Object.fromEntries(
        Object.entries(mappedVariablesForLead(x.lead, fieldMap)).filter(
          ([k]) => current[k] === undefined || current[k] === null || String(current[k]).trim() === ''
        )
      );
      if (Object.keys(additions).length > 0) {
        updates.push({ id, custom_variables: { ...current, ...additions } });
        existingVarsById.delete(id);
      }
    }
    await queryInChunks(
      updates,
      async (chunk) => {
        for (const u of chunk) {
          await supabase
            .from('leads')
            .update({ custom_variables: u.custom_variables })
            .eq('id', u.id)
            .eq('workspace_id', workspaceId);
        }
        return [];
      },
      { chunkSize: 10, concurrency: 4 }
    );
  }

  // One row per address, then cut to the room the plan has left.
  const seenNew = new Set<string>();
  const newLeads = normalizedForDb.filter((x) => {
    if (existingByEmail.has(x.dbEmail) || seenNew.has(x.dbEmail)) return false;
    seenNew.add(x.dbEmail);
    return true;
  });
  const room =
    params.maxNewLeads === undefined || params.maxNewLeads === null
      ? newLeads.length
      : Math.max(0, Math.floor(params.maxNewLeads));
  const toInsert = newLeads.slice(0, room);
  const skippedLimitCount = newLeads.length - toInsert.length;
  const insertedIds: string[] = [];

  if (toInsert.length > 0) {
    const cleanTag = listTag?.trim() || null;
    const baseRows = toInsert.map(({ lead: l, hasRealEmail, dbEmail }) => ({
      workspace_id: workspaceId,
      email: dbEmail,
      first_name: l.first_name || null,
      last_name: l.last_name || null,
      company: l.company || null,
      phone: l.phone || null,
      job_title: l.title || null,
      website: l.website || (l.domain ? `https://${l.domain}` : null),
      verification_status: l.email_status === 'verified' ? 'safe' : 'unverified',
      custom_fields: {
        domain: l.domain || null,
        city: l.city || null,
        state: l.state || null,
        country: l.country || null,
        location: l.location || null,
        industry: l.industry || null,
        company_size: l.company_size || null,
        employee_count: l.employee_count ?? null,
        annual_revenue: l.annual_revenue || null,
        founded_year: l.founded_year ?? null,
        company_phone: l.company_phone || null,
        seniority: l.seniority || null,
        department: l.department || null,
        keywords: l.keywords || null,
        technologies: l.technologies || null,
        funding_stage: l.funding_stage || null,
        linkedin_url: l.linkedin_url || null,
        company_linkedin_url: l.company_linkedin_url || null,
        twitter_url: l.twitter_url || null,
        facebook_url: l.facebook_url || null,
        source_provider: l.source_provider,
        enriched_by: l.enriched_by || null,
        enriched: Boolean(hasRealEmail || l.phone || l.enriched_at),
        lead_gen_job_id: jobId || null,
        list_tag: cleanTag,
        preview_only: !hasRealEmail,
        availability: l.availability || null,
        enriched_at: l.enriched_at || null,
      },
      custom_variables: {
        domain: l.domain || '',
        location: l.location || '',
        industry: l.industry || '',
        linkedin_url: l.linkedin_url || '',
        company_size: l.company_size || '',
        revenue: l.annual_revenue || '',
        founded_year: l.founded_year ? String(l.founded_year) : '',
        company_phone: l.company_phone || '',
        source_provider: l.source_provider,
        enriched_by: l.enriched_by || '',
        list_tag: cleanTag || '',
        ...(hasFieldMap ? mappedVariablesForLead(l, fieldMap) : {}),
      },
    }));

    // Try with migration 044 provenance columns first; fall back cleanly if 044 is not yet applied
    const rowsWithProvenance = baseRows.map((row, idx) => ({
      ...row,
      source_provider: toInsert[idx].lead.source_provider,
      lead_gen_job_id: jobId || null,
    }));
    // Country / state / city and the timezone they imply (migration 064).
    const rowsWithLocation = rowsWithProvenance.map((row, idx) =>
      withLeadLocationFields(row, {
        country: toInsert[idx].lead.country,
        state: toInsert[idx].lead.state,
        city: toInsert[idx].lead.city,
        location: toInsert[idx].lead.location,
        phone: row.phone,
      })
    );

    let insertRes = await supabase.from('leads').insert(rowsWithLocation).select('id, email');
    if (insertRes.error && isMissingColumnError(insertRes.error)) {
      insertRes = await supabase.from('leads').insert(rowsWithProvenance).select('id, email');
    }
    if (insertRes.error && /column .* does not exist/i.test(insertRes.error.message)) {
      insertRes = await supabase.from('leads').insert(baseRows).select('id, email');
    }
    if (insertRes.error) {
      throw new Error(insertRes.error.message);
    }

    for (const r of insertRes.data || []) {
      if (r?.id) insertedIds.push(String(r.id));
      if (r?.email && r?.id) existingByEmail.set(String(r.email).toLowerCase(), String(r.id));
    }
  }

  const allLeadIds = allDbEmails.map((e) => existingByEmail.get(e)).filter((id): id is string => Boolean(id));
  const realEmailLeadIds = Array.from(
    new Set(
      normalizedForDb
        .filter((x) => x.hasRealEmail)
        .map((x) => existingByEmail.get(x.dbEmail))
        .filter((id): id is string => Boolean(id))
    )
  );
  const skippedPreviewCount = normalizedForDb.filter((x) => !x.hasRealEmail).length;
  let enrolledCount = 0;

  let blockedCount = 0;
  let skippedOtherCampaignCount = 0;

  if (campaignId && realEmailLeadIds.length > 0) {
    const { data: camp } = await supabase
      .from('campaigns')
      .select('id, skip_if_in_other_campaign')
      .eq('id', campaignId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();

    if (!camp) {
      throw new Error('Target campaign not found in workspace');
    }

    // Never enroll someone on the blocklist or who unsubscribed (by address or domain).
    const emailById = new Map<string, string>();
    for (const x of normalizedForDb) {
      const id = existingByEmail.get(x.dbEmail);
      if (id && x.hasRealEmail) emailById.set(id, x.dbEmail);
    }
    const lookupKeys = Array.from(
      new Set(
        Array.from(emailById.values()).flatMap((e) => {
          const domain = e.split('@')[1] || '';
          return domain ? [e, domain] : [e];
        })
      )
    );
    const suppressed = await queryInChunks(
      lookupKeys,
      async (chunk) => findActiveSuppressions(supabase, workspaceId, chunk),
      { chunkSize: 200, concurrency: 4 }
    );
    const blocked = new Set(suppressed.map((b: any) => String(b.value || '').toLowerCase().trim()));
    const allowedIds = realEmailLeadIds.filter((id) => {
      const email = emailById.get(id) || '';
      return !blocked.has(email) && !blocked.has(email.split('@')[1] || '');
    });
    blockedCount = realEmailLeadIds.length - allowedIds.length;

    let otherCampaignIds = new Set<string>();
    if ((camp as any).skip_if_in_other_campaign && allowedIds.length > 0) {
      const { data: inOther } = await supabase
        .from('campaign_leads')
        .select('lead_id')
        .eq('workspace_id', workspaceId)
        .neq('campaign_id', campaignId)
        .in('lead_id', allowedIds)
        .in('status', ['pending', 'queued', 'sent']);
      otherCampaignIds = new Set((inOther || []).map((r: any) => String(r.lead_id)));
    }
    const toEnroll = allowedIds.filter((id) => !otherCampaignIds.has(id));
    skippedOtherCampaignCount = allowedIds.length - toEnroll.length;

    if (toEnroll.length > 0) {
      const nowIso = new Date().toISOString();
      // workspace_id is required (NOT NULL); without it every enrollment failed.
      // ignoreDuplicates: leads already in this campaign are left as they are.
      const { data: enrolled, error: enrollErr } = await supabase
        .from('campaign_leads')
        .upsert(
          toEnroll.map((lead_id) => ({
            workspace_id: workspaceId,
            campaign_id: campaignId,
            lead_id,
            status: 'pending',
            current_step_order: 1,
            next_send_at: nowIso,
          })),
          { onConflict: 'campaign_id,lead_id', ignoreDuplicates: true }
        )
        .select('id');
      if (enrollErr) throw new Error(enrollErr.message);
      enrolledCount = enrolled?.length || 0;
    }
  }

  return {
    savedCount: insertedIds.length,
    skippedLimitCount,
    enrolledCount,
    skippedPreviewCount: campaignId ? skippedPreviewCount : 0,
    blockedCount,
    skippedOtherCampaignCount,
    leadIds: allLeadIds,
  };
}

function mergeEnrichedLead(base: NormalizedLead, incoming: NormalizedLead, enrichedBy: string): NormalizedLead {
  const email = incoming.email || base.email;
  const phone = incoming.phone || base.phone || null;
  const hasRealEmail = Boolean(email && !email.startsWith('preview+'));
  const enrichedFlag = Boolean(hasRealEmail || phone || incoming.enriched_at || base.enriched_at);

  return {
    ...base,
    ...incoming,
    id: base.id || incoming.id || crypto.randomUUID(),
    first_name: incoming.first_name || base.first_name,
    last_name: (incoming.last_name && !incoming.last_name.includes('*') ? incoming.last_name : base.last_name) || incoming.last_name,
    full_name:
      (incoming.full_name && !incoming.full_name.includes('*') ? incoming.full_name : base.full_name) ||
      incoming.full_name,
    email,
    email_status: incoming.email_status || base.email_status,
    phone,
    phone_numbers: incoming.phone_numbers || base.phone_numbers,
    phone_status: incoming.phone_status || (phone ? 'revealed' : base.phone_status),
    phone_poll_request_id: incoming.phone_poll_request_id ?? base.phone_poll_request_id,
    company_phone: incoming.company_phone || base.company_phone,
    title: incoming.title || base.title,
    headline: incoming.headline || base.headline,
    summary: incoming.summary || base.summary,
    seniority: incoming.seniority || base.seniority,
    department: incoming.department || base.department,
    decision_maker: incoming.decision_maker ?? base.decision_maker,
    company: incoming.company || base.company,
    domain: incoming.domain || base.domain,
    website: incoming.website || base.website,
    location: incoming.location || base.location,
    company_location: incoming.company_location || base.company_location,
    city: incoming.city || base.city,
    state: incoming.state || base.state,
    country: incoming.country || base.country,
    industry: incoming.industry || base.industry,
    company_size: incoming.company_size || base.company_size,
    employee_count: incoming.employee_count ?? base.employee_count,
    annual_revenue: incoming.annual_revenue || base.annual_revenue,
    founded_year: incoming.founded_year ?? base.founded_year,
    inferred_years_experience: incoming.inferred_years_experience ?? base.inferred_years_experience,
    inferred_salary: incoming.inferred_salary || base.inferred_salary,
    funding_stage: incoming.funding_stage || base.funding_stage,
    all_emails: incoming.all_emails?.length ? incoming.all_emails : base.all_emails,
    all_phones: incoming.all_phones?.length ? incoming.all_phones : incoming.phone_numbers || base.all_phones,
    experience: incoming.experience?.length ? incoming.experience : base.experience,
    education: incoming.education?.length ? incoming.education : base.education,
    skills: incoming.skills?.length ? incoming.skills : base.skills,
    languages: incoming.languages?.length ? incoming.languages : base.languages,
    sources: incoming.sources?.length ? incoming.sources : base.sources,
    email_confidence: incoming.email_confidence ?? base.email_confidence,
    email_verified_at: incoming.email_verified_at || base.email_verified_at,
    linkedin_url: incoming.linkedin_url || base.linkedin_url,
    company_linkedin_url: incoming.company_linkedin_url || base.company_linkedin_url,
    twitter_url: incoming.twitter_url || base.twitter_url,
    company_twitter_url: incoming.company_twitter_url || base.company_twitter_url,
    facebook_url: incoming.facebook_url || base.facebook_url,
    github_url: incoming.github_url || base.github_url,
    technologies: incoming.technologies?.length ? incoming.technologies : base.technologies,
    keywords: incoming.keywords?.length ? incoming.keywords : base.keywords,
    provider_person_id: base.provider_person_id || incoming.provider_person_id,
    source_provider: base.source_provider,
    enriched_by: enrichedFlag ? enrichedBy : base.enriched_by || null,
    enriched: enrichedFlag,
    enriched_at: enrichedFlag ? incoming.enriched_at || base.enriched_at || new Date().toISOString() : null,
    preview_only: !hasRealEmail && !phone,
    access_tier: enrichedFlag ? 'enriched' : base.access_tier,
    is_obfuscated_contact: Boolean(base.is_obfuscated_contact && !hasRealEmail && !phone),
    availability: { ...(base.availability || {}), ...(incoming.availability || {}) },
    raw_metadata: { ...(base.raw_metadata || {}), ...(incoming.raw_metadata || {}) },
    raw_payload: { ...(base.raw_payload || {}), ...(incoming.raw_payload || {}) },
  };
}

/** Forager lookups running at once; it rate limits single lookups. */
const FORAGER_LANES = 5;

export async function enrichPreviewLeads(params: {
  leads: NormalizedLead[];
  preference: 'email_only' | 'phone_only' | 'email_and_phone';
  domainContactLimit?: number;
  icpFilterContext?: { titles?: string[]; departments?: string[]; seniorities?: string[] };
  byokOverrides?: Partial<Record<LeadGenProviderId, string | null | undefined>>;
  fetchFn?: typeof fetch;
  pollDelayMs?: number;
}): Promise<{
  leads: NormalizedLead[];
  enrichedCount: number;
  skippedAlreadyEnriched: number;
  creditsUsed: number;
  notes: string[];
  errors: Array<{ lead: string; provider: string; error: string }>;
}> {
  const {
    leads,
    preference,
    domainContactLimit = 5,
    icpFilterContext,
    byokOverrides,
    fetchFn = fetch,
    pollDelayMs = 2000,
  } = params;
  const needEmail = preference === 'email_only' || preference === 'email_and_phone';
  const needPhone = preference === 'phone_only' || preference === 'email_and_phone';

  const apolloKey = resolveLeadGenApiKey('apollo', byokOverrides);
  const hunterKey = resolveLeadGenApiKey('hunter', byokOverrides);
  const pdlKey = resolveLeadGenApiKey('pdl', byokOverrides);
  const prospeoKey = resolveLeadGenApiKey('prospeo', byokOverrides);
  const foragerKey = resolveLeadGenApiKey('forager', byokOverrides);
  const foragerAccount = resolveForagerAccountId();
  let foragerStopped: string | null = null;
  // Set once Prospeo says the key is bad, credits are gone or it is rate limiting, so the
  // rest of the batch doesn't keep calling it.
  let prospeoStopped: string | null = null;

  const enrichedLeads: NormalizedLead[] = [];
  const errors: Array<{ lead: string; provider: string; error: string }> = [];
  const notes: string[] = [];
  let enrichedCount = 0;
  let skippedAlreadyEnriched = 0;
  let creditsUsed = 0;

  async function runApolloEnrich(
    lead: NormalizedLead,
    reqEmail: boolean,
    reqPhone: boolean
  ): Promise<{ lead: NormalizedLead; didEnrich: boolean; error?: string }> {
    if (!apolloKey) {
      return { lead, didEnrich: false, error: 'Missing APOLLO_API_KEY' };
    }
    const res = await fetchFn('https://api.apollo.io/api/v1/people/match', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apolloKey,
      },
      body: JSON.stringify(buildApolloMatchPayload(lead, { needEmail: reqEmail, needPhone: reqPhone })),
      signal: AbortSignal.timeout(12_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { lead, didEnrich: false, error: json?.error || json?.message || `HTTP ${res.status}` };
    }

    const mapped = json?.person ? mapApolloPersonToLead(json.person, lead.industry, true) : null;
    let merged = mapped ? mergeEnrichedLead(lead, mapped, 'apollo') : lead;
    let didEnrich = Boolean((reqEmail && mapped?.email) || (reqPhone && mapped?.phone));

    const requestIdStr =
      json?.request_id_str ||
      (json?.request_id != null ? String(json.request_id) : null);

    if (reqPhone && !merged.phone && requestIdStr) {
      const pollRes = await pollApolloPhoneResult({
        requestId: String(requestIdStr),
        apiKey: apolloKey,
        fetchFn,
        maxPolls: 3,
        pollDelayMs,
      });

      if (pollRes.status === 'completed' && pollRes.phone) {
        didEnrich = true;
        merged = {
          ...merged,
          phone: pollRes.phone,
          phone_numbers: pollRes.phoneNumbers.length > 0 ? pollRes.phoneNumbers : merged.phone_numbers,
          company_phone: pollRes.companyPhone || merged.company_phone,
          phone_status: 'revealed',
          phone_poll_request_id: null,
          preview_only: false,
          enriched: true,
          enriched_by: 'apollo',
          enriched_at: new Date().toISOString(),
          access_tier: 'enriched',
          raw_payload: {
            ...(merged.raw_payload || {}),
            ...(pollRes.rawPerson ? { apollo_phone_poll: pollRes.rawPerson } : {}),
          },
        };
      } else if (pollRes.status === 'pending') {
        merged = {
          ...merged,
          phone_status: 'pending',
          phone_poll_request_id: String(requestIdStr),
        };
      }
    }

    return { lead: merged, didEnrich };
  }

  /**
   * Prospeo enrich-person (https://prospeo.io/api-docs/enrich-person), by the person_id its
   * search returned. 1 credit for an email, 10 for a mobile (email included); a repeat within
   * 90 days is free.
   */
  async function runProspeoEnrich(
    lead: NormalizedLead,
    reqEmail: boolean,
    reqPhone: boolean
  ): Promise<{ lead: NormalizedLead; didEnrich: boolean; credits: number; error?: string; noMatch?: boolean }> {
    if (!prospeoKey) return { lead, didEnrich: false, credits: 0, error: 'Missing PROSPEO_API_KEY' };
    if (prospeoStopped) return { lead, didEnrich: false, credits: 0, error: prospeoStopped };

    const personId = asCleanString(lead.reveal_handle || lead.raw_metadata?.reveal_handle || lead.provider_person_id);
    const data: Record<string, string> = {};
    if (personId) data.person_id = personId;
    else {
      if (lead.linkedin_url) data.linkedin_url = lead.linkedin_url;
      if (lead.full_name) data.full_name = lead.full_name;
      if (lead.domain) data.company_website = lead.domain;
      else if (lead.company) data.company_name = lead.company;
    }
    if (!data.person_id && !data.linkedin_url && !(data.full_name && (data.company_website || data.company_name))) {
      return { lead, didEnrich: false, credits: 0, error: 'Prospeo needs the person id, a LinkedIn URL or a name and company' };
    }

    const res = await fetchFn('https://api.prospeo.io/enrich-person', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-KEY': prospeoKey },
      body: JSON.stringify({
        data,
        // Asking for a verified email when only a phone is wanted would turn away people with a phone.
        only_verified_email: reqEmail,
        enrich_mobile: reqPhone,
        only_verified_mobile: reqPhone && !reqEmail,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json: any = await res.json().catch(() => ({}));
    const code = String(json?.error_code || '');

    if (res.status === 429) {
      prospeoStopped = 'Prospeo rate limit (429)';
      return { lead, didEnrich: false, credits: 0, error: prospeoStopped };
    }
    if (code === 'NO_MATCH') return { lead, didEnrich: false, credits: 0, noMatch: true, error: 'Prospeo found no contact' };
    if (code === 'INSUFFICIENT_CREDITS') {
      prospeoStopped = 'Prospeo credits used up';
      return { lead, didEnrich: false, credits: 0, error: prospeoStopped };
    }
    if (code === 'INVALID_API_KEY') {
      prospeoStopped = 'Prospeo API key is invalid';
      return { lead, didEnrich: false, credits: 0, error: prospeoStopped };
    }
    if (!res.ok || json?.error) {
      return { lead, didEnrich: false, credits: 0, error: `Prospeo error ${code || res.status}` };
    }

    const mapped = mapProspeoResultToLead({ person: json?.person, company: json?.company });
    if (!mapped) return { lead, didEnrich: false, credits: 0, noMatch: true, error: 'Prospeo found no contact' };
    const merged = mergeEnrichedLead(lead, { ...mapped, source_provider: lead.source_provider }, 'prospeo');
    const gotEmail = Boolean(mapped.email);
    const gotPhone = Boolean(mapped.phone);
    const didEnrich = (reqEmail && gotEmail) || (reqPhone && gotPhone);
    const credits = json?.free_enrichment ? 0 : gotPhone && reqPhone ? 10 : gotEmail ? 1 : 0;
    return { lead: merged, didEnrich, credits };
  }

  // A Forager email can take a minute to arrive, so these people are looked up together rather
  // than one after another, and share one waiting time.
  const foragerFound = new Map<NormalizedLead, ForagerRevealResult | Error>();
  if (foragerKey && foragerAccount) {
    const queue = leads.filter(
      (l) =>
        String(l.source_provider || '').toLowerCase() === 'forager' &&
        ((needEmail && !(l.email && !l.email.startsWith('preview+'))) || (needPhone && !l.phone))
    );
    const deadline = Date.now() + FORAGER_EMAIL_WAIT_MS;
    let next = 0;
    const lane = async () => {
      while (next < queue.length && !foragerStopped) {
        const lead = queue[next++];
        try {
          const r = await revealForagerContact({
            lead,
            wantEmail: needEmail && !(lead.email && !lead.email.startsWith('preview+')),
            wantPhone: needPhone && !lead.phone,
            apiKey: foragerKey,
            accountId: foragerAccount,
            fetchFn,
            pollDelayMs: params.pollDelayMs === 0 ? 0 : undefined,
            deadline,
          });
          if (r.stop) foragerStopped = r.error || 'Forager stopped';
          foragerFound.set(lead, r);
        } catch (err: any) {
          foragerFound.set(lead, err instanceof Error ? err : new Error('Forager lookup failed'));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(FORAGER_LANES, queue.length) }, lane));
  }

  for (const rawLead of leads) {
    const lead: NormalizedLead = { ...rawLead, id: rawLead.id || crypto.randomUUID() };
    const provider = (lead.source_provider || '').toLowerCase();
    const hasRealEmail = Boolean(lead.email && !lead.email.startsWith('preview+'));
    const hasPhone = Boolean(lead.phone);
    const stillNeedsEmail = needEmail && !hasRealEmail;
    const stillNeedsPhone = needPhone && !hasPhone;

    if (!stillNeedsEmail && !stillNeedsPhone) {
      skippedAlreadyEnriched += 1;
      enrichedLeads.push(lead);
      continue;
    }

    // 1. Provider-strict Hunter routing (NEVER leak Hunter rows into PDL)
    if (provider === 'hunter') {
      if (!stillNeedsEmail && stillNeedsPhone) {
        errors.push({ lead: lead.full_name, provider: 'hunter', error: 'Hunter does not support phone-only reveal' });
        enrichedLeads.push(lead);
        continue;
      }
      if (!hunterKey) {
        errors.push({ lead: lead.full_name, provider: 'hunter', error: 'Missing HUNTER_API_KEY' });
        enrichedLeads.push(lead);
        continue;
      }

      const handle = lead.reveal_handle || lead.raw_metadata?.reveal_handle;
      if (handle) {
        try {
          const res = await fetchFn(
            `https://api.hunter.io/v2/multi-domain-search/reveal?api_key=${encodeURIComponent(hunterKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ handles: [String(handle)] }),
              signal: AbortSignal.timeout(12_000),
            }
          );
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            errors.push({
              lead: lead.full_name,
              provider: 'hunter',
              error: json?.errors?.[0]?.details || `Hunter reveal HTTP ${res.status}`,
            });
            enrichedLeads.push(lead);
          } else {
            const unlocked = Array.isArray(json?.data)
              ? json.data[0]
              : Array.isArray(json?.data?.contacts)
              ? json.data.contacts[0]
              : json?.data;
            const revealedEmail =
              typeof unlocked?.email === 'string' && unlocked.email.includes('@')
                ? unlocked.email.trim().toLowerCase()
                : '';
            const unlockedFirst = asCleanString(unlocked?.first_name) || lead.first_name;
            const unlockedLast = asCleanString(unlocked?.last_name) || lead.last_name;
            const unlockedFull =
              asCleanString(unlocked?.full_name) ||
              (`${unlockedFirst} ${unlockedLast}`.trim() || lead.full_name);
            const hdrCr = Number(res.headers?.get?.('x-credits-used') ?? '0');
            const usedCr = Number.isFinite(hdrCr) && hdrCr > 0 ? hdrCr : revealedEmail ? 1 : 0;
            creditsUsed += usedCr;
            if (revealedEmail) enrichedCount += 1;
            enrichedLeads.push({
              ...lead,
              first_name: unlockedFirst,
              last_name: unlockedLast,
              full_name: unlockedFull,
              email: revealedEmail || lead.email,
              email_status: unlocked?.verification?.status === 'valid' ? 'verified' : lead.email_status,
              phone: asCleanString(unlocked?.phone_number) || lead.phone,
              linkedin_url: asCleanString(unlocked?.linkedin_url) || lead.linkedin_url,
              preview_only: !revealedEmail && !lead.email,
              enriched: Boolean(revealedEmail || lead.email),
              enriched_by: revealedEmail ? 'hunter' : lead.enriched_by || null,
              credits_used: usedCr,
              access_tier: revealedEmail ? 'enriched' : lead.access_tier,
              enriched_at: revealedEmail ? new Date().toISOString() : lead.enriched_at,
              raw_payload: { ...(lead.raw_payload || {}), reveal_response: unlocked },
            });
          }
        } catch (err: any) {
          errors.push({ lead: lead.full_name, provider: 'hunter', error: err?.message || 'Hunter reveal failed' });
          enrichedLeads.push(lead);
        }
        continue;
      }

      if (lead.record_kind === 'company' && lead.domain) {
        try {
          const expanded = await expandHunterDomainContacts({
            domain: lead.domain,
            apiKey: hunterKey,
            limit: domainContactLimit,
            titles: icpFilterContext?.titles,
            departments: icpFilterContext?.departments,
            seniorities: icpFilterContext?.seniorities,
            baseLead: lead,
            fetchFn,
          });
          creditsUsed += expanded.creditsUsed;
          if (expanded.note) notes.push(expanded.note);
          if (!expanded.ok || expanded.leads.length === 0) {
            errors.push({
              lead: lead.company || lead.domain,
              provider: 'hunter',
              error: expanded.error || 'No personal emails found on domain',
            });
            enrichedLeads.push(lead);
          } else {
            enrichedCount += expanded.leads.length;
            notes.push(`Pulled ${expanded.leads.length} contact(s) from ${lead.domain}`);
            enrichedLeads.push(...expanded.leads);
          }
        } catch (err: any) {
          errors.push({ lead: lead.company || lead.domain, provider: 'hunter', error: err?.message || 'Hunter domain search failed' });
          enrichedLeads.push(lead);
        }
        continue;
      }

      if (lead.domain && lead.first_name && lead.last_name) {
        try {
          const u = new URL('https://api.hunter.io/v2/email-finder');
          u.searchParams.set('domain', lead.domain);
          u.searchParams.set('first_name', lead.first_name);
          u.searchParams.set('last_name', lead.last_name);
          u.searchParams.set('api_key', hunterKey);
          const res = await fetchFn(u.toString(), { method: 'GET', signal: AbortSignal.timeout(10_000) });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            errors.push({
              lead: lead.full_name,
              provider: 'hunter',
              error: json?.errors?.[0]?.details || `HTTP ${res.status}`,
            });
            enrichedLeads.push(lead);
          } else if (typeof json?.data?.email === 'string' && json.data.email.includes('@')) {
            enrichedCount += 1;
            enrichedLeads.push({
              ...lead,
              email: json.data.email.trim().toLowerCase(),
              email_status: json.data.verification?.status === 'valid' ? 'verified' : lead.email_status,
              preview_only: false,
              enriched: true,
              enriched_by: 'hunter',
              access_tier: 'enriched',
              enriched_at: new Date().toISOString(),
              raw_payload: { ...(lead.raw_payload || {}), email_finder: json.data },
            });
          } else {
            enrichedLeads.push(lead);
          }
        } catch (err: any) {
          errors.push({ lead: lead.full_name, provider: 'hunter', error: err?.message || 'Hunter email-finder failed' });
          enrichedLeads.push(lead);
        }
        continue;
      }

      errors.push({
        lead: lead.full_name,
        provider: 'hunter',
        error: 'Hunter lead requires reveal_handle, domain, or full name + domain',
      });
      enrichedLeads.push(lead);
      continue;
    }

    // 2. Smart Cross-Provider Unlock for Masked PDL Starter Rows (NEVER re-call PDL enrich when masked!)
    const isPdlMaskedRow =
      provider === 'pdl' &&
      (Boolean(lead.is_obfuscated_contact) ||
        Boolean(lead.raw_metadata?.is_obfuscated_contact) ||
        typeof lead.raw_payload?.work_email === 'boolean' ||
        typeof lead.raw_payload?.mobile_phone === 'boolean' ||
        lead.access_tier === 'pdl_starter_masked');

    if (provider === 'pdl' && isPdlMaskedRow) {
      let current = lead;
      let unlocked = false;

      // 2a. Try Hunter Email Finder first when full name + domain exist
      if (stillNeedsEmail && hunterKey && current.domain && current.first_name && current.last_name) {
        try {
          const u = new URL('https://api.hunter.io/v2/email-finder');
          u.searchParams.set('domain', current.domain);
          u.searchParams.set('first_name', current.first_name);
          u.searchParams.set('last_name', current.last_name);
          u.searchParams.set('api_key', hunterKey);
          const res = await fetchFn(u.toString(), { method: 'GET', signal: AbortSignal.timeout(10_000) });
          const json = await res.json().catch(() => ({}));
          if (res.ok && typeof json?.data?.email === 'string' && json.data.email.includes('@')) {
            unlocked = true;
            enrichedCount += 1;
            current = {
              ...current,
              email: json.data.email.trim().toLowerCase(),
              email_status: json.data.verification?.status === 'valid' ? 'verified' : 'found',
              preview_only: false,
              enriched: true,
              enriched_by: 'hunter',
              access_tier: 'enriched',
              is_obfuscated_contact: false,
              enriched_at: new Date().toISOString(),
              raw_payload: { ...(current.raw_payload || {}), hunter_email_finder: json.data },
            };
          }
        } catch {
          // Fall through cleanly to Apollo People Match
        }
      }

      // 2b. Try Apollo People Match if email still needed (or phone needed) and Apollo identifiers exist
      const needApolloAfterHunter = (stillNeedsEmail && !current.email) || (stillNeedsPhone && !current.phone);
      const hasApolloIdentifiers =
        Boolean(current.linkedin_url) ||
        (Boolean(current.first_name) && Boolean(current.last_name) && Boolean(current.domain || current.company));

      if (needApolloAfterHunter && apolloKey && hasApolloIdentifiers) {
        try {
          const apolloRes = await runApolloEnrich(
            current,
            stillNeedsEmail && !current.email,
            stillNeedsPhone && !current.phone
          );
          current = apolloRes.lead;
          if (apolloRes.didEnrich) {
            if (!unlocked) enrichedCount += 1;
            unlocked = true;
          } else if (apolloRes.error) {
            errors.push({ lead: lead.full_name, provider: 'apollo', error: apolloRes.error });
          }
        } catch (err: any) {
          errors.push({ lead: lead.full_name, provider: 'apollo', error: err?.message || 'Apollo cross-unlock failed' });
        }
      }

      if (!unlocked && !errors.some((e) => e.lead === lead.full_name)) {
        errors.push({
          lead: lead.full_name,
          provider: current.enriched_by || 'apollo/hunter',
          error: 'No unlocked contact returned by Hunter or Apollo (PDL Starter masks values cleanly)',
        });
      }
      enrichedLeads.push(current);
      continue;
    }

    // Forager people are looked up only at Forager: no other provider is charged for them.
    if (provider === 'forager') {
      let current = lead;
      let error: string | undefined;
      const r = foragerFound.get(rawLead);
      if (!foragerKey) error = 'Missing FORAGER_API_KEY';
      else if (!foragerAccount) error = 'Missing FORAGER_ACCOUNT_ID';
      else if (!r) error = foragerStopped || 'Forager lookup failed';
      else if (r instanceof Error) error = r.message || 'Forager lookup failed';
      else {
        creditsUsed += r.credits;
        error = r.error;
        if (r.email || r.phone) {
          enrichedCount += 1;
          current = {
            ...lead,
            email: r.email || lead.email,
            email_status: r.email ? 'verified' : lead.email_status,
            phone: r.phone || lead.phone || null,
            phone_status: r.phone ? 'revealed' : lead.phone_status,
            preview_only: false,
            is_obfuscated_contact: false,
            enriched: true,
            enriched_by: 'forager',
            access_tier: 'enriched',
            enriched_at: new Date().toISOString(),
          };
        } else if (!error) {
          error = 'Forager found no contact';
        }
      }
      if (error) errors.push({ lead: lead.full_name, provider: 'forager', error });
      enrichedLeads.push(current);
      continue;
    }

    // 3. Prospeo leads reveal through Prospeo first; Apollo is the fallback when Prospeo can't.
    if (provider === 'prospeo') {
      let current = lead;
      let unlocked = false;
      const missingEmail = () => stillNeedsEmail && !(current.email && !current.email.startsWith('preview+'));
      const missingPhone = () => stillNeedsPhone && !current.phone;
      if (prospeoKey) {
        try {
          const pr = await runProspeoEnrich(lead, stillNeedsEmail, stillNeedsPhone);
          current = pr.lead;
          creditsUsed += pr.credits;
          if (pr.didEnrich) unlocked = true;
          if (pr.error && !pr.noMatch) errors.push({ lead: lead.full_name, provider: 'prospeo', error: pr.error });
        } catch (err: any) {
          errors.push({ lead: lead.full_name, provider: 'prospeo', error: err?.message || 'Prospeo enrich failed' });
        }
      }
      if ((missingEmail() || missingPhone()) && apolloKey) {
        try {
          const apolloRes = await runApolloEnrich(current, missingEmail(), missingPhone());
          current = apolloRes.lead;
          if (apolloRes.didEnrich) unlocked = true;
          else if (apolloRes.error) errors.push({ lead: lead.full_name, provider: 'apollo', error: apolloRes.error });
        } catch (err: any) {
          errors.push({ lead: lead.full_name, provider: 'apollo', error: err?.message || 'Apollo enrich failed' });
        }
      }
      if (unlocked) enrichedCount += 1;
      if (!unlocked && !errors.some((e) => e.lead === lead.full_name)) {
        errors.push({
          lead: lead.full_name,
          provider: prospeoKey ? 'prospeo' : 'apollo',
          error: prospeoKey ? 'Prospeo found no contact' : 'Missing PROSPEO_API_KEY',
        });
      }
      enrichedLeads.push(current);
      continue;
    }

    // 4. Apollo reveal via people/match + async poll_only=true phone support
    if (provider === 'apollo' || (apolloKey && provider !== 'pdl')) {
      try {
        const apolloRes = await runApolloEnrich(lead, stillNeedsEmail, stillNeedsPhone);
        if (apolloRes.didEnrich) enrichedCount += 1;
        if (apolloRes.error) {
          errors.push({ lead: lead.full_name, provider: 'apollo', error: apolloRes.error });
        }
        enrichedLeads.push(apolloRes.lead);
      } catch (err: any) {
        errors.push({ lead: lead.full_name, provider: 'apollo', error: err?.message || 'Apollo enrich failed' });
        enrichedLeads.push(lead);
      }
      continue;
    }

    // 5. Unmasked / Paid PDL enrich
    const hasValidPdlMinimum =
      Boolean(lead.linkedin_url) ||
      (Boolean(lead.first_name) &&
        Boolean(lead.last_name) &&
        Boolean(lead.company || lead.domain || lead.location));

    if (provider === 'pdl' && pdlKey && hasValidPdlMinimum) {
      try {
        const u = new URL('https://api.peopledatalabs.com/v5/person/enrich');
        if (lead.linkedin_url) u.searchParams.set('profile', lead.linkedin_url);
        if (lead.first_name) u.searchParams.set('first_name', lead.first_name);
        if (lead.last_name) u.searchParams.set('last_name', lead.last_name);
        if (lead.company || lead.domain) u.searchParams.set('company', lead.company || lead.domain);
        if (stillNeedsEmail && !stillNeedsPhone) u.searchParams.set('required', 'emails');
        if (stillNeedsPhone && !stillNeedsEmail) u.searchParams.set('required', 'phone_numbers');

        const res = await fetchFn(u.toString(), {
          method: 'GET',
          headers: { 'X-Api-Key': pdlKey },
          signal: AbortSignal.timeout(12_000),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          errors.push({
            lead: lead.full_name,
            provider: 'pdl',
            error: json?.error?.message || `HTTP ${res.status}`,
          });
          enrichedLeads.push(lead);
        } else if (json?.data) {
          const mappedPdl = mapPdlRecordToLead(json.data, lead.industry, true);
          if (mappedPdl) {
            const merged = mergeEnrichedLead(lead, mappedPdl, 'pdl');
            if (merged.email !== lead.email || merged.phone !== lead.phone) enrichedCount += 1;
            enrichedLeads.push(merged);
          } else {
            enrichedLeads.push(lead);
          }
        } else {
          enrichedLeads.push(lead);
        }
      } catch (err: any) {
        errors.push({ lead: lead.full_name, provider: 'pdl', error: err?.message || 'PDL enrich failed' });
        enrichedLeads.push(lead);
      }
      continue;
    }

    enrichedLeads.push(lead);
  }

  return { leads: enrichedLeads, enrichedCount, skippedAlreadyEnriched, creditsUsed, notes, errors };
}
