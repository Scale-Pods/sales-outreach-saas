import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
import { rowSpendUsd } from '@/lib/email/ai-budget';
import { CREDITS_PER_USD, getCreditMarkup } from '@/lib/credits/pricing';
import { CreditAdjustError, adjustWorkspaceCredits, parseCreditChange } from '@/lib/email/admin/credit-adjust';
import { recordAuditLog } from '@/lib/email/audit-log';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

function monthStartIso(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** What a ledger row was for, in a word or two, for grouping. */
export function ledgerBucket(row: any): string {
  if (String(row.idempotency_key || '').startsWith('admin_adjust:')) return Number(row.credits_delta || 0) >= 0 ? 'admin.added' : 'admin.adjustment';
  if (row.feature) return String(row.feature);
  if (row.model === 'reoon-power' || String(row.idempotency_key || '').startsWith('reoon_verify')) return 'email.verification';
  if (row.tier === 'metered_agent' || row.tier === 'free_chat') return 'copilot';
  return String(row.tier || 'other');
}

/**
 * What a lead provider or the e-mail checker charged ScalePods for one ledger row; null for anything
 * else. Those are charged in credits at cost x markup, so a row with no recorded provider cost is
 * worked back from its credits. AI rows (they name a model) are not data fees: their cost is in
 * ai_usage_log.
 */
export function dataFee(row: any, markup: number): { kind: 'leads' | 'verification'; usd: number } | null {
  const spent = -Number(row.credits_delta || 0);
  if (spent <= 0 || (row.model && row.model !== 'reoon-power')) return null;
  const bucket = ledgerBucket(row);
  const kind = bucket === 'leads.search' || bucket === 'leads.enrich' ? 'leads' : bucket === 'email.verification' ? 'verification' : null;
  return kind && { kind, usd: Number(row.provider_cost_usd || 0) || spent / CREDITS_PER_USD / markup };
}

/**
 * Admin: one workspace's credit balance and this month's AI / lead / verification spend.
 * Credits come from ai_credit_ledger; real provider cost (USD) from ai_usage_log (platform keys only).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.workspace.credits',
      workspaceId: validId ? id : null,
      reason: 'Read-only credit and AI spend view',
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validId) throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      const since = monthStartIso();

      const [poolRes, ledger, usage, recentRes] = await Promise.all([
        publicDb
          .from('workspace_ai_credits')
          .select('balance, reserved, monthly_allowance, plan_tier, next_monthly_reset_at, updated_at')
          .eq('workspace_id', id)
          .maybeSingle(),
        fetchAllRows<any>(
          () => publicDb.from('ai_credit_ledger').select('*').eq('workspace_id', id).eq('status', 'settled').gte('created_at', since),
          { maxRows: 50_000 }
        ),
        fetchAllRows<any>(
          () =>
            publicDb
              .from('ai_usage_log')
              .select('id, key_owner, provider, model, feature, input_tokens, cached_input_tokens, output_tokens, cost_usd')
              .eq('workspace_id', id)
              .gte('created_at', since),
          { maxRows: 200_000 }
        ),
        publicDb
          .from('ai_credit_ledger')
          .select('*')
          .eq('workspace_id', id)
          .neq('status', 'reserved')
          .order('created_at', { ascending: false })
          .limit(25),
      ]);

      // Credits used and added this month, by what used them
      const byFeature = new Map<string, { credits: number; calls: number; providerUsd: number }>();
      let creditsUsed = 0;
      let creditsAdded = 0;
      const markup = getCreditMarkup();
      const fees = { leads: 0, verification: 0 };
      for (const row of ledger.rows) {
        const delta = Number(row.credits_delta || 0);
        if (delta >= 0) {
          creditsAdded += delta;
          continue;
        }
        creditsUsed += -delta;
        const k = ledgerBucket(row);
        const b = byFeature.get(k) || { credits: 0, calls: 0, providerUsd: 0 };
        b.credits += -delta;
        b.calls += 1;
        const fee = dataFee(row, markup);
        if (fee) fees[fee.kind] += fee.usd;
        b.providerUsd += fee ? fee.usd : Number(row.provider_cost_usd || 0);
        byFeature.set(k, b);
      }

      // Real model cost (USD), platform keys vs the workspace's own keys
      const byModel = new Map<string, { calls: number; input: number; output: number; usd: number; platform: boolean }>();
      let platformUsd = 0;
      let ownKeyUsd = 0;
      for (const u of usage.rows) {
        const usd = rowSpendUsd(u);
        const platform = u.key_owner !== 'workspace';
        if (platform) platformUsd += usd;
        else ownKeyUsd += usd;
        const k = `${u.model || 'unknown'}${platform ? '' : ' (own key)'}`;
        const b = byModel.get(k) || { calls: 0, input: 0, output: 0, usd: 0, platform };
        b.calls += 1;
        b.input += Number(u.input_tokens || 0) + Number(u.cached_input_tokens || 0);
        b.output += Number(u.output_tokens || 0);
        b.usd += usd;
        byModel.set(k, b);
      }

      const pool = poolRes.data;
      const result = {
        month_start: since,
        markup,
        credits_per_usd: CREDITS_PER_USD,
        pool: pool
          ? {
              balance: r2(Number(pool.balance || 0)),
              reserved: r2(Number(pool.reserved || 0)),
              available: r2(Math.max(0, Number(pool.balance || 0) - Number(pool.reserved || 0))),
              monthly_allowance: r2(Number(pool.monthly_allowance || 0)),
              plan_tier: pool.plan_tier,
              next_reset_at: pool.next_monthly_reset_at,
            }
          : null,
        month: {
          credits_used: r2(creditsUsed),
          credits_added: r2(creditsAdded),
          // what those credits are worth to the customer, and what the platform keys actually cost us
          credits_value_usd: r4(creditsUsed / CREDITS_PER_USD),
          platform_cost_usd: r4(platformUsd),
          lead_fee_usd: r4(fees.leads),
          verification_fee_usd: r4(fees.verification),
          own_key_cost_usd: r4(ownKeyUsd),
          by_feature: [...byFeature.entries()]
            .map(([feature, b]) => ({ feature, credits: r2(b.credits), calls: b.calls, provider_usd: r4(b.providerUsd) }))
            .sort((a, b) => b.credits - a.credits),
          by_model: [...byModel.entries()]
            .map(([model, b]) => ({ model, ...b, usd: r4(b.usd) }))
            .sort((a, b) => b.usd - a.usd),
          truncated: ledger.truncated || usage.truncated,
        },
        recent: (recentRes.data || [])
          .filter((r: any) => Number(r.credits_delta || 0) !== 0)
          .map((r: any) => ({
            id: r.id,
            at: r.created_at,
            what: ledgerBucket(r),
            credits: r2(Number(r.credits_delta || 0)),
            model: r.model || null,
          })),
      };
      return { workspaceId: id, result };
    }
  );
}

/**
 * Admin: add (positive amount) or remove (negative amount) a workspace's AI credits.
 * Body: { amount: number, note?: string, requestId?: string, ticketId?, reason? }
 * Logged in the admin audit log, the workspace's activity log and its credit history.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'billing.override',
      action: 'admin.workspace.credits.adjust',
      workspaceId: validId ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb, adminCtx) => {
      if (!validId) throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      let body: Record<string, any> = {};
      try {
        body = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
      const { ticketId } = requireTicketAndReason(body);
      const reason = note || (typeof body.reason === 'string' && body.reason.trim()) || 'Credit adjustment';
      // The browser sends one id per click, so a double submit can't change credits twice.
      const requestId =
        typeof body.requestId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(body.requestId) ? body.requestId : crypto.randomUUID();

      const { data: beforePool } = await publicDb
        .from('workspace_ai_credits')
        .select('balance, reserved')
        .eq('workspace_id', id)
        .maybeSingle();

      let out;
      try {
        const amount = parseCreditChange(body.amount);
        out = await adjustWorkspaceCredits(publicDb as any, id, amount, `${id}:${requestId}`);
      } catch (err) {
        if (err instanceof CreditAdjustError) throw new AdminAuthError(err.status, err.code, err.message);
        throw err;
      }

      if (!out.idempotent) {
        await recordAuditLog({
          workspaceId: id,
          actorUserId: null,
          actorEmail: adminCtx.email,
          action: out.delta > 0 ? 'credits.added_by_admin' : 'credits.removed_by_admin',
          resourceType: 'ai_credits',
          resourceId: out.ledgerId,
          affectedCount: Math.abs(out.delta),
          request,
          metadata: { credits: out.delta, note: note || null, ticket_id: ticketId, by_scalepods_admin: true },
        });
      }

      const verb = out.delta > 0 ? 'Added' : 'Removed';
      return {
        workspaceId: id,
        ticketId,
        reason,
        before: { balance: beforePool?.balance ?? null, reserved: beforePool?.reserved ?? null },
        after: { credits: out.delta, balance: out.balance, available: out.available, ledger_id: out.ledgerId, note: note || null },
        result: {
          message: out.idempotent
            ? 'That change was already applied.'
            : `${verb} ${Math.abs(out.delta).toLocaleString()} credits. Available now: ${out.available?.toLocaleString() ?? 'unknown'}.`,
          credits: out.delta,
          balance: out.balance,
          available: out.available,
        },
      };
    }
  );
}
