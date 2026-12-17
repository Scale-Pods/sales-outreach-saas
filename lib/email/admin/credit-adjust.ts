/**
 * Adding or removing a workspace's AI credits from the developer console.
 * Adds go through apply_workspace_ai_credit_topup (tier 'adjustment'); removals through
 * charge_ai_credits (feature 'admin.adjustment'), so both land in ai_credit_ledger, the
 * workspace's credit history, and are safe to retry with the same key.
 */

type RpcDb = { rpc: (fn: string, args: Record<string, unknown>) => any };

export const MAX_ADMIN_CREDIT_CHANGE = 100_000;

export class CreditAdjustError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export function parseCreditChange(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw.trim()) : Number(raw);
  if (!Number.isFinite(n) || n === 0) throw new CreditAdjustError(400, 'INVALID_AMOUNT', 'Enter a number of credits other than 0');
  const rounded = (Math.sign(n) * Math.round(Math.abs(n) * 100)) / 100;
  if (rounded === 0) throw new CreditAdjustError(400, 'INVALID_AMOUNT', 'Enter a number of credits other than 0');
  if (Math.abs(rounded) > MAX_ADMIN_CREDIT_CHANGE) {
    throw new CreditAdjustError(400, 'AMOUNT_TOO_LARGE', `At most ${MAX_ADMIN_CREDIT_CHANGE.toLocaleString()} credits per change`);
  }
  return rounded;
}

export interface CreditAdjustResult {
  delta: number;
  balance: number | null;
  available: number | null;
  ledgerId: string | null;
  idempotent: boolean;
}

export async function adjustWorkspaceCredits(
  db: RpcDb,
  workspaceId: string,
  delta: number,
  idempotencyKey: string
): Promise<CreditAdjustResult> {
  const key = `admin_adjust:${idempotencyKey}`.slice(0, 200);
  if (delta > 0) {
    const { data, error } = await db.rpc('apply_workspace_ai_credit_topup', {
      p_workspace_id: workspaceId,
      p_idempotency_key: key,
      p_credits: delta,
      p_tier: 'adjustment',
      p_user_id: null,
    });
    if (error) throw new CreditAdjustError(500, 'ADD_FAILED', error.message || 'Could not add credits');
    const row = (Array.isArray(data) ? data[0] : data) || {};
    if (row.ok === false) throw new CreditAdjustError(400, String(row.code || 'ADD_FAILED'), `Could not add credits (${row.code})`);
    return {
      delta,
      balance: row.balance == null ? null : Number(row.balance),
      available: row.available == null ? null : Number(row.available),
      ledgerId: row.ledger_id || null,
      idempotent: !!row.idempotent,
    };
  }

  const { data, error } = await db.rpc('charge_ai_credits', {
    p_workspace_id: workspaceId,
    p_idempotency_key: key,
    p_credits: -delta,
    p_feature: 'admin.adjustment',
    p_provider_cost_usd: 0,
    p_model: null,
    p_input_tokens: 0,
    p_output_tokens: 0,
    p_user_id: null,
    p_allow_partial: false,
  });
  if (error) throw new CreditAdjustError(500, 'REMOVE_FAILED', error.message || 'Could not remove credits');
  const row = (Array.isArray(data) ? data[0] : data) || {};
  if (row.ok === false && row.code === 'INSUFFICIENT_CREDITS') {
    throw new CreditAdjustError(
      409,
      'INSUFFICIENT_CREDITS',
      `Only ${Number(row.available ?? 0).toLocaleString()} credits are available to remove`
    );
  }
  if (row.ok === false) throw new CreditAdjustError(400, String(row.code || 'REMOVE_FAILED'), `Could not remove credits (${row.code})`);
  return {
    delta,
    balance: row.balance == null ? null : Number(row.balance),
    available: row.available == null ? null : Number(row.available),
    ledgerId: row.ledger_id || null,
    idempotent: !!row.idempotent,
  };
}
