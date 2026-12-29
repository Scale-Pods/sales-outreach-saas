/**
 * Credits held for one paid lead run.
 *
 * Before any provider is paid, the most the run can cost is set aside with the same
 * reserve / settle / release functions the AI assistant uses (migration 046). So:
 * - a run that the workspace can't afford doesn't start,
 * - two runs at once can't spend the same credits,
 * - each checkpoint charges only what was revealed, and the rest goes back at the end
 *   (finished, stopped or failed),
 * - the same request sent twice is refused the second time.
 */
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { chargeWorkspaceCredits } from '@/lib/credits/charge';
import { isMissingFunction } from '@/lib/email/billing/plan-credits';

const PREFIX = 'leads.hold:';
/** A hold this old belongs to a run that died; a live run renews its hold at every checkpoint. */
const STALE_HOLD_MS = 15 * 60_000;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type HoldFeature = 'leads.search' | 'leads.enrich';

export interface HoldCharge {
  charged: number;
  /** The workspace couldn't cover all of it: stop revealing. */
  insufficient: boolean;
}

export interface CreditHold {
  charge(credits: number, jobKey: string): Promise<HoldCharge>;
  /** Gives back whatever wasn't used. Safe to call more than once. */
  close(): Promise<void>;
}

export type OpenHoldResult =
  | { ok: true; hold: CreditHold }
  | { ok: false; reason: 'insufficient'; available: number }
  | { ok: false; reason: 'duplicate' };

/** Credits this workspace can spend right now. Null when unknown. Never cached. */
export async function freshAvailableCredits(workspaceId: string, admin: any = createAdminClient()): Promise<number | null> {
  try {
    const { data, error } = await admin
      .from('workspace_ai_credits')
      .select('balance, reserved')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error || !data) return null;
    return round2(Math.max(0, Number(data.balance || 0) - Number(data.reserved || 0)));
  } catch {
    return null;
  }
}

async function releaseStaleHolds(admin: any, workspaceId: string): Promise<void> {
  try {
    const { data } = await admin
      .from('ai_credit_ledger')
      .select('idempotency_key, created_at')
      .eq('workspace_id', workspaceId)
      .eq('status', 'reserved')
      .lt('created_at', new Date(Date.now() - STALE_HOLD_MS).toISOString())
      .limit(50);
    for (const row of data || []) {
      const key = String(row.idempotency_key || '');
      if (!key.startsWith(PREFIX)) continue;
      await admin.rpc('release_ai_credit_reservation', {
        p_workspace_id: workspaceId,
        p_idempotency_key: key,
        p_reason: 'stale lead run',
      });
    }
  } catch {
    // Housekeeping only; the run goes on.
  }
}

/** Used when the hold functions aren't in the database: charge as before, after the work. */
function passthroughHold(params: { workspaceId: string; userId: string | null; feature: HoldFeature; admin: any }): CreditHold {
  return {
    async charge(credits, jobKey) {
      if (credits <= 0) return { charged: 0, insufficient: false };
      const res = await chargeWorkspaceCredits(
        {
          workspaceId: params.workspaceId,
          userId: params.userId,
          feature: params.feature,
          credits,
          idempotencyKey: `${params.feature}:${jobKey}`,
          allowPartial: true,
        },
        params.admin
      );
      return { charged: res.charged, insufficient: res.insufficient || (!res.skipped && res.charged + 0.005 < credits) };
    },
    async close() {},
  };
}

export async function openCreditHold(params: {
  workspaceId: string;
  userId?: string | null;
  feature: HoldFeature;
  /** One per request. Sending the same one again is refused. */
  runRef?: string | null;
  amount: number;
  admin?: any;
}): Promise<OpenHoldResult> {
  const { workspaceId, feature } = params;
  const userId = params.userId || null;
  const admin = params.admin || createAdminClient();
  const runRef = params.runRef || crypto.randomUUID();
  let amount = round2(Math.max(0, params.amount));
  if (amount <= 0) return { ok: true, hold: passthroughHold({ workspaceId, userId, feature, admin }) };

  await releaseStaleHolds(admin, workspaceId);

  let step = 0;
  const keyFor = (n: number) => `${PREFIX}${runRef}:${n}`;
  const reserve = async (key: string, value: number): Promise<any> => {
    const { data, error } = await admin.rpc('reserve_ai_credits', {
      p_workspace_id: workspaceId,
      p_user_id: userId,
      p_idempotency_key: key,
      p_conversation_id: null,
      p_message_id: null,
      p_estimated_max: value,
      p_model: null,
    });
    if (error) {
      if (isMissingFunction(error)) return null;
      throw new Error(`Could not hold credits: ${String(error.message).slice(0, 160)}`);
    }
    return Array.isArray(data) ? data[0] : data;
  };

  const first = await reserve(keyFor(0), amount);
  if (first === null) return { ok: true, hold: passthroughHold({ workspaceId, userId, feature, admin }) };
  if (first.idempotent) return { ok: false, reason: 'duplicate' };
  if (first.ok === false) return { ok: false, reason: 'insufficient', available: Number(first.available || 0) };

  let open = true;

  return {
    ok: true,
    hold: {
      async charge(credits) {
        const due = round2(Math.max(0, credits));
        if (due <= 0) return { charged: 0, insufficient: false };
        if (!open) return { charged: 0, insufficient: true };

        const key = keyFor(step);
        const { data, error } = await admin.rpc('settle_ai_credits', {
          p_workspace_id: workspaceId,
          p_idempotency_key: key,
          p_actual_credits: due,
          p_provider_cost_usd: 0,
          p_input_tokens: 0,
          p_cached_tokens: 0,
          p_output_tokens: 0,
          p_reasoning_tokens: 0,
          p_tool_summary: [],
        });
        if (error) throw new Error(`Could not charge credits: ${String(error.message).slice(0, 160)}`);
        const row: any = Array.isArray(data) ? data[0] : data;
        open = false;
        const charged = Number(row?.charged || 0);
        // So billing history names it as a lead charge, not the AI assistant.
        await admin
          .from('ai_credit_ledger')
          .update({ feature })
          .eq('workspace_id', workspaceId)
          .eq('idempotency_key', key);

        const short = charged + 0.005 < due;
        amount = round2(Math.max(0, amount - charged));
        if (!short && amount > 0) {
          step += 1;
          let next = await reserve(keyFor(step), amount);
          if (next?.ok === false && Number(next.available || 0) > 0) {
            // Something else was spent in between: hold what is left.
            amount = round2(Number(next.available));
            step += 1;
            next = await reserve(keyFor(step), amount);
          }
          open = Boolean(next && next.ok !== false);
        }
        return { charged, insufficient: short || (!open && amount > 0) };
      },
      async close() {
        if (!open) return;
        open = false;
        await admin.rpc('release_ai_credit_reservation', {
          p_workspace_id: workspaceId,
          p_idempotency_key: keyFor(step),
          p_reason: 'lead run finished',
        });
        await admin
          .from('ai_credit_ledger')
          .update({ feature })
          .eq('workspace_id', workspaceId)
          .eq('idempotency_key', keyFor(step));
      },
    },
  };
}
