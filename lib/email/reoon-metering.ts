import crypto from 'node:crypto';
import {
  getWorkspaceCreditBalance,
  releaseTurnCredits,
  reserveTurnCredits,
  settleTurnCredits,
  type AiCreditEngineOptions,
} from '@/lib/ai/core/credits';
import {
  REOON_CACHE_WINDOW_DAYS,
  REOON_CONCLUSIVE_STATUSES,
  UNIFIED_CREDIT_RATES,
  UNIFIED_PROVIDER_COGS_USD,
  calculateReoonVerificationCredits,
} from '@/lib/credits/pricing';
import type { ReoonSingleResult } from '@/lib/email/reoon';

export interface VerifiableLeadCandidate {
  id: string;
  email: string;
  verification_status?: string | null;
  verified_at?: string | null;
}

export interface PartitionedVerificationLeads<T extends VerifiableLeadCandidate> {
  cached: T[];
  uncached: T[];
  uniqueUncachedEmails: string[];
}

export class UnifiedInsufficientCreditsError extends Error {
  status = 402;
  code = 'INSUFFICIENT_CREDITS';
  requiredCredits: number;
  availableCredits: number;
  upgradeUrl = '/dashboard/billing';

  constructor(availableCredits: number, requiredCredits: number) {
    super('Not enough workspace credits to verify these emails.');
    this.name = 'UnifiedInsufficientCreditsError';
    this.availableCredits = availableCredits;
    this.requiredCredits = requiredCredits;
  }
}

export function isConclusiveRecentVerification(
  verificationStatus?: string | null,
  verifiedAt?: string | null,
  nowMs = Date.now()
): boolean {
  const status = String(verificationStatus || '').toLowerCase().trim();
  if (!REOON_CONCLUSIVE_STATUSES.has(status)) return false;
  if (!verifiedAt) return false;
  const verifiedMs = Date.parse(verifiedAt);
  if (Number.isNaN(verifiedMs)) return false;
  const maxAgeMs = REOON_CACHE_WINDOW_DAYS * 86_400_000;
  return nowMs - verifiedMs <= maxAgeMs;
}

export function partitionLeadsByVerificationCache<T extends VerifiableLeadCandidate>(
  leads: T[],
  nowMs = Date.now()
): PartitionedVerificationLeads<T> {
  const cached: T[] = [];
  const uncached: T[] = [];
  const uniqueEmailSet = new Set<string>();

  for (const lead of leads) {
    const cleanEmail = String(lead.email || '').toLowerCase().trim();
    if (!cleanEmail) continue;
    if (isConclusiveRecentVerification(lead.verification_status, lead.verified_at, nowMs)) {
      cached.push(lead);
    } else {
      uncached.push(lead);
      uniqueEmailSet.add(cleanEmail);
    }
  }

  return {
    cached,
    uncached,
    uniqueUncachedEmails: Array.from(uniqueEmailSet),
  };
}

export interface ReoonBatchExecutionSummary {
  total: number;
  cachedCount: number;
  verifiedCount: number;
  unknownRefundedCount: number;
  creditsCharged: number;
  remainingCredits: number;
}

export async function executeReoonBatchWithCredits<T extends VerifiableLeadCandidate>(params: {
  workspaceId: string;
  userId: string;
  leads: T[];
  idempotencyKey?: string;
  verifyEmail: (email: string) => Promise<ReoonSingleResult>;
  creditOpts?: AiCreditEngineOptions;
  nowMs?: number;
}): Promise<{
  results: Array<{ email: string; status: string; cached: boolean; creditsCharged: number }>;
  summary: ReoonBatchExecutionSummary;
}> {
  const { cached, uncached, uniqueUncachedEmails } = partitionLeadsByVerificationCache(
    params.leads,
    params.nowMs
  );

  const balanceBefore = await getWorkspaceCreditBalance(
    params.workspaceId,
    100,
    params.creditOpts
  );
  const { creditsRequired } = calculateReoonVerificationCredits(uniqueUncachedEmails.length);

  if (uniqueUncachedEmails.length === 0) {
    return {
      results: cached.map((l) => ({
        email: String(l.email).toLowerCase().trim(),
        status: String(l.verification_status || 'safe').toLowerCase(),
        cached: true,
        creditsCharged: 0,
      })),
      summary: {
        total: params.leads.length,
        cachedCount: cached.length,
        verifiedCount: 0,
        unknownRefundedCount: 0,
        creditsCharged: 0,
        remainingCredits: balanceBefore.available,
      },
    };
  }

  if (balanceBefore.available < creditsRequired) {
    throw new UnifiedInsufficientCreditsError(balanceBefore.available, creditsRequired);
  }

  const idempotencyKey =
    params.idempotencyKey || `reoon_verify:${crypto.randomUUID()}`;

  const reserveRes = await reserveTurnCredits(
    {
      workspaceId: params.workspaceId,
      userId: params.userId,
      idempotencyKey,
      estimatedMax: creditsRequired,
      model: 'reoon-power',
    },
    params.creditOpts
  );

  if (!reserveRes.ok) {
    throw new UnifiedInsufficientCreditsError(reserveRes.available, creditsRequired);
  }

  const emailResults = new Map<string, ReoonSingleResult>();
  let conclusiveCount = 0;
  let unknownCount = 0;

  try {
    for (const email of uniqueUncachedEmails) {
      try {
        const res = await params.verifyEmail(email);
        emailResults.set(email, res);
        if (res.status === 'unknown') {
          unknownCount += 1;
        } else {
          conclusiveCount += 1;
        }
      } catch (err: any) {
        emailResults.set(email, {
          email,
          status: 'unknown',
          raw: { error: err?.message || 'Reoon verify failed' },
        });
        unknownCount += 1;
      }
    }

    const { creditsRequired: actualCredits, estimatedProviderCostUsd } =
      calculateReoonVerificationCredits(conclusiveCount);

    const settled = await settleTurnCredits(
      {
        workspaceId: params.workspaceId,
        idempotencyKey,
        actualCredits,
        providerCostUsd: estimatedProviderCostUsd,
        inputTokens: 0,
        outputTokens: 0,
        toolSummary: [
          {
            name: 'reoon_verify',
            count: conclusiveCount,
            weight: UNIFIED_CREDIT_RATES.reoon_verify,
          },
        ],
      },
      params.creditOpts
    );

    const remainingCredits =
      typeof settled.available === 'number'
        ? settled.available
        : (await getWorkspaceCreditBalance(params.workspaceId, 100, params.creditOpts)).available;

    const results = [
      ...cached.map((l) => ({
        email: String(l.email).toLowerCase().trim(),
        status: String(l.verification_status || 'safe').toLowerCase(),
        cached: true,
        creditsCharged: 0,
      })),
      ...uncached.map((l) => {
        const cleanEmail = String(l.email).toLowerCase().trim();
        const r = emailResults.get(cleanEmail);
        const status = r?.status || 'unknown';
        return {
          email: cleanEmail,
          status,
          cached: false,
          creditsCharged: status === 'unknown' ? 0 : UNIFIED_CREDIT_RATES.reoon_verify,
        };
      }),
    ];

    return {
      results,
      summary: {
        total: params.leads.length,
        cachedCount: cached.length,
        verifiedCount: conclusiveCount,
        unknownRefundedCount: unknownCount,
        creditsCharged: actualCredits,
        remainingCredits,
      },
    };
  } catch (err) {
    await releaseTurnCredits(
      { workspaceId: params.workspaceId, idempotencyKey },
      params.creditOpts
    ).catch(() => {});
    throw err;
  }
}

export { UNIFIED_PROVIDER_COGS_USD };
