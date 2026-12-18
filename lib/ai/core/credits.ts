import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  DEFAULT_FREE_CHAT_DAILY_LIMIT,
  DEFAULT_RESERVE_CREDITS,
  sanitizeToolSummary,
  type ExecutedToolWeight,
  type SanitizedToolSummaryItem,
} from '@/lib/ai/core/pricing';

export class CreditSystemUnavailableError extends Error {
  status = 503;
  code = 'CREDIT_SYSTEM_UNAVAILABLE';

  constructor(message = 'AI credit ledger is temporarily unavailable. Please try again.') {
    super(message);
    this.name = 'CreditSystemUnavailableError';
  }
}

export interface WorkspaceCreditBalance {
  workspace_id: string;
  plan_tier: string;
  balance: number;
  reserved: number;
  available: number;
  monthly_allowance: number;
  free_chat_count_today: number;
  free_chat_reset_at: string;
  next_monthly_reset_at: string;
  updated_at: string;
  /** Credits carried over from the previous plan, spent first (076). */
  rollover_balance?: number;
  /** When the carried-over credits run out (076). */
  rollover_expires_at?: string | null;
}

export interface ReserveCreditsResult {
  ok: boolean;
  idempotent: boolean;
  code: string;
  ledger_id?: string;
  status?: 'reserved' | 'settled' | 'released' | 'refunded';
  reserved_amount?: number;
  balance: number;
  reserved: number;
  available: number;
  required?: number;
}

export interface SettleCreditsResult {
  ok: boolean;
  idempotent: boolean;
  code: string;
  ledger_id?: string;
  status?: string;
  credits_delta?: number;
  charged?: number;
  released_reserve?: number;
  balance?: number;
  reserved?: number;
  available?: number;
}

export interface ReleaseCreditsResult {
  ok: boolean;
  idempotent: boolean;
  code: string;
  ledger_id?: string;
  status?: string;
  released_reserve?: number;
  balance?: number;
  reserved?: number;
  available?: number;
}

export interface FreeChatQuotaResult {
  allowed: boolean;
  used_today: number;
  daily_limit: number;
  reset_at: string;
}

export interface MonthlyResetResult {
  ok: boolean;
  workspaces_reset: number;
}

export interface TopupCreditsResult {
  ok: boolean;
  idempotent: boolean;
  ledger_id?: string;
  balance: number;
  reserved: number;
  available: number;
}

export interface AiCreditEngineOptions {
  supabase?: SupabaseClient;
  memoryStore?: InMemoryAiCreditStore;
}

interface MemoryLedgerRow {
  id: string;
  workspace_id: string;
  user_id: string | null;
  conversation_id: string | null;
  message_id: string | null;
  idempotency_key: string;
  tier: 'free_chat' | 'metered_agent' | 'external_tool' | 'refund' | 'adjustment' | 'topup' | 'monthly_reset';
  status: 'reserved' | 'settled' | 'released' | 'refunded';
  reserved_amount: number;
  credits_delta: number;
  provider_cost_usd: number;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  tool_summary: SanitizedToolSummaryItem[];
  model: string | null;
  created_at: string;
  settled_at: string | null;
}

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * Non-production deterministic store used ONLY when NODE_ENV !== 'production'
 * AND ALLOW_MEMORY_CREDIT_FALLBACK === 'true' (or explicitly injected in unit tests).
 */
export class InMemoryAiCreditStore {
  readonly balances = new Map<string, WorkspaceCreditBalance>();
  readonly ledger = new Map<string, MemoryLedgerRow>();

  private ledgerKey(workspaceId: string, idempotencyKey: string): string {
    return `${workspaceId}::${idempotencyKey}`;
  }

  ensureWorkspace(workspaceId: string, defaultAllowance = 100): WorkspaceCreditBalance {
    const existing = this.balances.get(workspaceId);
    if (existing) return existing;

    const now = Date.now();
    const nextDay = new Date(now);
    nextDay.setUTCHours(24, 0, 0, 0);
    const nextMonth = new Date(now + 30 * 86400_000);

    const allowance = round2(Math.max(0, defaultAllowance));
    const row: WorkspaceCreditBalance = {
      workspace_id: workspaceId,
      plan_tier: allowance >= 2000 ? 'scale' : allowance >= 500 ? 'growth' : 'starter',
      balance: allowance,
      reserved: 0,
      available: allowance,
      monthly_allowance: allowance,
      free_chat_count_today: 0,
      free_chat_reset_at: nextDay.toISOString(),
      next_monthly_reset_at: nextMonth.toISOString(),
      updated_at: new Date(now).toISOString(),
    };
    this.balances.set(workspaceId, row);
    return row;
  }

  reserve(params: {
    workspaceId: string;
    userId: string;
    idempotencyKey: string;
    conversationId?: string | null;
    messageId?: string | null;
    estimatedMax: number;
    model?: string | null;
  }): ReserveCreditsResult {
    if (!params.idempotencyKey?.trim()) {
      const bal = this.ensureWorkspace(params.workspaceId);
      return { ok: false, idempotent: false, code: 'INVALID_IDEMPOTENCY_KEY', balance: bal.balance, reserved: bal.reserved, available: bal.available };
    }

    const bal = this.ensureWorkspace(params.workspaceId);
    const existing = this.ledger.get(this.ledgerKey(params.workspaceId, params.idempotencyKey));
    if (existing) {
      return {
        ok: true,
        idempotent: true,
        code: 'IDEMPOTENT_REPLAY',
        ledger_id: existing.id,
        status: existing.status,
        reserved_amount: existing.reserved_amount,
        balance: bal.balance,
        reserved: bal.reserved,
        available: round2(Math.max(0, bal.balance - bal.reserved)),
      };
    }

    const est = round2(Math.max(0, params.estimatedMax));
    const available = round2(bal.balance - bal.reserved);
    if (available < est) {
      return {
        ok: false,
        idempotent: false,
        code: 'INSUFFICIENT_CREDITS',
        balance: bal.balance,
        reserved: bal.reserved,
        available: Math.max(0, available),
        required: est,
      };
    }

    bal.reserved = round2(bal.reserved + est);
    bal.available = round2(Math.max(0, bal.balance - bal.reserved));
    bal.updated_at = new Date().toISOString();

    const row: MemoryLedgerRow = {
      id: crypto.randomUUID(),
      workspace_id: params.workspaceId,
      user_id: params.userId,
      conversation_id: params.conversationId || null,
      message_id: params.messageId || null,
      idempotency_key: params.idempotencyKey,
      tier: 'metered_agent',
      status: 'reserved',
      reserved_amount: est,
      credits_delta: 0,
      provider_cost_usd: 0,
      input_tokens: 0,
      cached_input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
      tool_summary: [],
      model: params.model || null,
      created_at: new Date().toISOString(),
      settled_at: null,
    };
    this.ledger.set(this.ledgerKey(params.workspaceId, params.idempotencyKey), row);

    return {
      ok: true,
      idempotent: false,
      code: 'RESERVED',
      ledger_id: row.id,
      status: 'reserved',
      reserved_amount: est,
      balance: bal.balance,
      reserved: bal.reserved,
      available: bal.available,
    };
  }

  settle(params: {
    workspaceId: string;
    idempotencyKey: string;
    actualCredits: number;
    providerCostUsd: number;
    inputTokens: number;
    cachedTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    toolSummary?: Array<ExecutedToolWeight | SanitizedToolSummaryItem>;
  }): SettleCreditsResult {
    const bal = this.balances.get(params.workspaceId);
    if (!bal) return { ok: false, idempotent: false, code: 'WORKSPACE_CREDITS_NOT_FOUND' };

    const ledgerRow = this.ledger.get(this.ledgerKey(params.workspaceId, params.idempotencyKey));
    if (!ledgerRow) return { ok: false, idempotent: false, code: 'RESERVATION_NOT_FOUND' };

    if (ledgerRow.status === 'settled') {
      return {
        ok: true,
        idempotent: true,
        code: 'ALREADY_SETTLED',
        ledger_id: ledgerRow.id,
        status: 'settled',
        credits_delta: ledgerRow.credits_delta,
        balance: bal.balance,
        reserved: bal.reserved,
        available: round2(Math.max(0, bal.balance - bal.reserved)),
      };
    }

    if (ledgerRow.status === 'released') {
      return {
        ok: false,
        idempotent: false,
        code: 'ALREADY_RELEASED',
        ledger_id: ledgerRow.id,
        status: 'released',
        balance: bal.balance,
        reserved: bal.reserved,
        available: round2(Math.max(0, bal.balance - bal.reserved)),
      };
    }

    const releaseAmt = round2(Math.min(ledgerRow.reserved_amount, bal.reserved));
    const chargeAmt = round2(Math.min(Math.max(0, params.actualCredits), bal.balance));

    bal.reserved = round2(Math.max(0, bal.reserved - releaseAmt));
    bal.balance = round2(Math.max(0, bal.balance - chargeAmt));
    bal.available = round2(Math.max(0, bal.balance - bal.reserved));
    bal.updated_at = new Date().toISOString();

    ledgerRow.status = 'settled';
    ledgerRow.credits_delta = -chargeAmt;
    ledgerRow.provider_cost_usd = Math.max(0, params.providerCostUsd);
    ledgerRow.input_tokens = Math.max(0, Math.floor(params.inputTokens));
    ledgerRow.cached_input_tokens = Math.max(0, Math.floor(params.cachedTokens));
    ledgerRow.output_tokens = Math.max(0, Math.floor(params.outputTokens));
    ledgerRow.reasoning_tokens = Math.max(0, Math.floor(params.reasoningTokens));
    ledgerRow.tool_summary = sanitizeToolSummary(params.toolSummary || []);
    ledgerRow.settled_at = new Date().toISOString();

    return {
      ok: true,
      idempotent: false,
      code: 'SETTLED',
      ledger_id: ledgerRow.id,
      status: 'settled',
      credits_delta: -chargeAmt,
      charged: chargeAmt,
      released_reserve: releaseAmt,
      balance: bal.balance,
      reserved: bal.reserved,
      available: bal.available,
    };
  }

  release(params: { workspaceId: string; idempotencyKey: string }): ReleaseCreditsResult {
    const bal = this.balances.get(params.workspaceId);
    if (!bal) return { ok: false, idempotent: false, code: 'WORKSPACE_CREDITS_NOT_FOUND' };

    const ledgerRow = this.ledger.get(this.ledgerKey(params.workspaceId, params.idempotencyKey));
    if (!ledgerRow) return { ok: false, idempotent: false, code: 'RESERVATION_NOT_FOUND' };

    if (ledgerRow.status !== 'reserved') {
      return {
        ok: true,
        idempotent: true,
        code: 'ALREADY_FINALIZED',
        ledger_id: ledgerRow.id,
        status: ledgerRow.status,
        balance: bal.balance,
        reserved: bal.reserved,
        available: round2(Math.max(0, bal.balance - bal.reserved)),
      };
    }

    const releaseAmt = round2(Math.min(ledgerRow.reserved_amount, bal.reserved));
    bal.reserved = round2(Math.max(0, bal.reserved - releaseAmt));
    bal.available = round2(Math.max(0, bal.balance - bal.reserved));
    bal.updated_at = new Date().toISOString();

    ledgerRow.status = 'released';
    ledgerRow.credits_delta = 0;
    ledgerRow.settled_at = new Date().toISOString();

    return {
      ok: true,
      idempotent: false,
      code: 'RELEASED',
      ledger_id: ledgerRow.id,
      status: 'released',
      released_reserve: releaseAmt,
      balance: bal.balance,
      reserved: bal.reserved,
      available: bal.available,
    };
  }

  consumeFreeChat(workspaceId: string, dailyLimit = DEFAULT_FREE_CHAT_DAILY_LIMIT): FreeChatQuotaResult {
    const bal = this.ensureWorkspace(workspaceId);
    const now = Date.now();
    if (now >= new Date(bal.free_chat_reset_at).getTime()) {
      bal.free_chat_count_today = 0;
      const nextDay = new Date(now);
      nextDay.setUTCHours(24, 0, 0, 0);
      bal.free_chat_reset_at = nextDay.toISOString();
    }

    if (bal.free_chat_count_today >= dailyLimit) {
      return {
        allowed: false,
        used_today: bal.free_chat_count_today,
        daily_limit: dailyLimit,
        reset_at: bal.free_chat_reset_at,
      };
    }

    bal.free_chat_count_today += 1;
    bal.updated_at = new Date(now).toISOString();
    return {
      allowed: true,
      used_today: bal.free_chat_count_today,
      daily_limit: dailyLimit,
      reset_at: bal.free_chat_reset_at,
    };
  }

  resetDueMonthly(): MonthlyResetResult {
    const now = Date.now();
    let count = 0;
    for (const bal of this.balances.values()) {
      if (now >= new Date(bal.next_monthly_reset_at).getTime()) {
        const nextBal = round2(Math.max(bal.balance, bal.monthly_allowance));
        const delta = round2(nextBal - bal.balance);
        bal.balance = nextBal;
        bal.available = round2(Math.max(0, bal.balance - bal.reserved));
        const nextResetIso = new Date(now + 30 * 86400_000).toISOString();
        bal.next_monthly_reset_at = nextResetIso;
        bal.updated_at = new Date(now).toISOString();

        const key = `monthly_reset:${nextResetIso}`;
        this.ledger.set(this.ledgerKey(bal.workspace_id, key), {
          id: crypto.randomUUID(),
          workspace_id: bal.workspace_id,
          user_id: null,
          conversation_id: null,
          message_id: null,
          idempotency_key: key,
          tier: 'monthly_reset',
          status: 'settled',
          reserved_amount: 0,
          credits_delta: delta,
          provider_cost_usd: 0,
          input_tokens: 0,
          cached_input_tokens: 0,
          output_tokens: 0,
          reasoning_tokens: 0,
          tool_summary: [],
          model: null,
          created_at: new Date(now).toISOString(),
          settled_at: new Date(now).toISOString(),
        });
        count += 1;
      }
    }
    return { ok: true, workspaces_reset: count };
  }

  topup(params: {
    workspaceId: string;
    idempotencyKey: string;
    credits: number;
    tier?: 'topup' | 'refund' | 'adjustment';
    userId?: string | null;
  }): TopupCreditsResult {
    const bal = this.ensureWorkspace(params.workspaceId);
    const key = this.ledgerKey(params.workspaceId, params.idempotencyKey);
    const existing = this.ledger.get(key);
    if (existing) {
      return {
        ok: true,
        idempotent: true,
        ledger_id: existing.id,
        balance: bal.balance,
        reserved: bal.reserved,
        available: round2(Math.max(0, bal.balance - bal.reserved)),
      };
    }

    const amount = round2(Math.max(0, params.credits));
    bal.balance = round2(bal.balance + amount);
    bal.available = round2(Math.max(0, bal.balance - bal.reserved));
    bal.updated_at = new Date().toISOString();

    const row: MemoryLedgerRow = {
      id: crypto.randomUUID(),
      workspace_id: params.workspaceId,
      user_id: params.userId || null,
      conversation_id: null,
      message_id: null,
      idempotency_key: params.idempotencyKey,
      tier: params.tier || 'topup',
      status: 'settled',
      reserved_amount: 0,
      credits_delta: amount,
      provider_cost_usd: 0,
      input_tokens: 0,
      cached_input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
      tool_summary: [],
      model: null,
      created_at: new Date().toISOString(),
      settled_at: new Date().toISOString(),
    };
    this.ledger.set(key, row);

    return {
      ok: true,
      idempotent: false,
      ledger_id: row.id,
      balance: bal.balance,
      reserved: bal.reserved,
      available: bal.available,
    };
  }
}

export const devMemoryAiCreditStore = new InMemoryAiCreditStore();

function isMemoryFallbackAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_MEMORY_CREDIT_FALLBACK === 'true';
}

function resolveSupabaseAdmin(opts?: AiCreditEngineOptions): SupabaseClient | null {
  if (opts?.supabase) return opts.supabase;
  try {
    return createAdminClient();
  } catch (err: any) {
    if (isMemoryFallbackAllowed()) return null;
    throw new CreditSystemUnavailableError(err?.message || 'Supabase admin client unavailable for AI credits');
  }
}

function isInfraOrMissingRpcError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    code === '42P01' ||
    /could not find the function|does not exist|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(msg)
  );
}

function assertDbOrFallback<T>(err: any, fallbackFn: () => T): T {
  if (isMemoryFallbackAllowed() && isInfraOrMissingRpcError(err)) {
    return fallbackFn();
  }
  throw new CreditSystemUnavailableError(err?.message || 'AI credit RPC execution failed');
}

export async function getWorkspaceCreditBalance(
  workspaceId: string,
  defaultAllowance = 100,
  opts?: AiCreditEngineOptions
): Promise<WorkspaceCreditBalance> {
  if (opts?.memoryStore) {
    return opts.memoryStore.ensureWorkspace(workspaceId, defaultAllowance);
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.ensureWorkspace(workspaceId, defaultAllowance);
  }

  const { data, error } = await admin.rpc('ensure_workspace_ai_credits', {
    p_workspace_id: workspaceId,
    p_default_allowance: defaultAllowance,
  });

  if (error) {
    return assertDbOrFallback(error, () => devMemoryAiCreditStore.ensureWorkspace(workspaceId, defaultAllowance));
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new CreditSystemUnavailableError('Failed to resolve workspace AI credit balance');
  }

  const balance = round2(Number(row.balance || 0));
  const reserved = round2(Number(row.reserved || 0));
  return {
    workspace_id: String(row.workspace_id),
    plan_tier: String(row.plan_tier || 'starter'),
    balance,
    reserved,
    available: round2(Math.max(0, balance - reserved)),
    monthly_allowance: round2(Number(row.monthly_allowance || defaultAllowance)),
    free_chat_count_today: Number(row.free_chat_count_today || 0),
    free_chat_reset_at: String(row.free_chat_reset_at),
    next_monthly_reset_at: String(row.next_monthly_reset_at),
    updated_at: String(row.updated_at),
    rollover_balance: round2(Math.max(0, Number(row.rollover_balance || 0))),
    rollover_expires_at: row.rollover_expires_at ? String(row.rollover_expires_at) : null,
  };
}

export async function reserveTurnCredits(
  params: {
    workspaceId: string;
    userId: string;
    idempotencyKey: string;
    conversationId?: string | null;
    messageId?: string | null;
    estimatedMax?: number;
    model?: string | null;
  },
  opts?: AiCreditEngineOptions
): Promise<ReserveCreditsResult> {
  const estimatedMax = params.estimatedMax ?? DEFAULT_RESERVE_CREDITS;
  if (opts?.memoryStore) {
    return opts.memoryStore.reserve({ ...params, estimatedMax });
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.reserve({ ...params, estimatedMax });
  }

  const { data, error } = await admin.rpc('reserve_ai_credits', {
    p_workspace_id: params.workspaceId,
    p_user_id: params.userId,
    p_idempotency_key: params.idempotencyKey,
    p_conversation_id: params.conversationId || null,
    p_message_id: params.messageId || null,
    p_estimated_max: estimatedMax,
    p_model: params.model || null,
  });

  if (error) {
    return assertDbOrFallback(error, () => devMemoryAiCreditStore.reserve({ ...params, estimatedMax }));
  }

  return data as ReserveCreditsResult;
}

export async function settleTurnCredits(
  params: {
    workspaceId: string;
    idempotencyKey: string;
    actualCredits: number;
    providerCostUsd: number;
    inputTokens: number;
    cachedTokens?: number;
    outputTokens: number;
    reasoningTokens?: number;
    toolSummary?: ExecutedToolWeight[];
  },
  opts?: AiCreditEngineOptions
): Promise<SettleCreditsResult> {
  const cleanSummary = sanitizeToolSummary(params.toolSummary || []);
  const cachedTokens = params.cachedTokens ?? 0;
  const reasoningTokens = params.reasoningTokens ?? 0;

  if (opts?.memoryStore) {
    return opts.memoryStore.settle({
      ...params,
      cachedTokens,
      reasoningTokens,
      toolSummary: cleanSummary,
    });
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.settle({
      ...params,
      cachedTokens,
      reasoningTokens,
      toolSummary: cleanSummary,
    });
  }

  const { data, error } = await admin.rpc('settle_ai_credits', {
    p_workspace_id: params.workspaceId,
    p_idempotency_key: params.idempotencyKey,
    p_actual_credits: params.actualCredits,
    p_provider_cost_usd: params.providerCostUsd,
    p_input_tokens: params.inputTokens,
    p_cached_tokens: cachedTokens,
    p_output_tokens: params.outputTokens,
    p_reasoning_tokens: reasoningTokens,
    p_tool_summary: cleanSummary,
  });

  if (error) {
    return assertDbOrFallback(error, () =>
      devMemoryAiCreditStore.settle({
        ...params,
        cachedTokens,
        reasoningTokens,
        toolSummary: cleanSummary,
      })
    );
  }

  return data as SettleCreditsResult;
}

export async function releaseTurnCredits(
  params: {
    workspaceId: string;
    idempotencyKey: string;
    reason?: string;
  },
  opts?: AiCreditEngineOptions
): Promise<ReleaseCreditsResult> {
  if (opts?.memoryStore) {
    return opts.memoryStore.release(params);
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.release(params);
  }

  const { data, error } = await admin.rpc('release_ai_credit_reservation', {
    p_workspace_id: params.workspaceId,
    p_idempotency_key: params.idempotencyKey,
    p_reason: params.reason || 'aborted',
  });

  if (error) {
    return assertDbOrFallback(error, () => devMemoryAiCreditStore.release(params));
  }

  return data as ReleaseCreditsResult;
}

export async function consumeFreeChatTurn(
  params: {
    workspaceId: string;
    dailyLimit?: number;
  },
  opts?: AiCreditEngineOptions
): Promise<FreeChatQuotaResult> {
  const dailyLimit = params.dailyLimit ?? DEFAULT_FREE_CHAT_DAILY_LIMIT;
  if (opts?.memoryStore) {
    return opts.memoryStore.consumeFreeChat(params.workspaceId, dailyLimit);
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.consumeFreeChat(params.workspaceId, dailyLimit);
  }

  const { data, error } = await admin.rpc('consume_free_chat_turn', {
    p_workspace_id: params.workspaceId,
    p_daily_limit: dailyLimit,
  });

  if (error) {
    return assertDbOrFallback(error, () => devMemoryAiCreditStore.consumeFreeChat(params.workspaceId, dailyLimit));
  }

  return data as FreeChatQuotaResult;
}

export async function resetDueWorkspaceAiCredits(opts?: AiCreditEngineOptions): Promise<MonthlyResetResult> {
  if (opts?.memoryStore) {
    return opts.memoryStore.resetDueMonthly();
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.resetDueMonthly();
  }

  const { data, error } = await admin.rpc('reset_due_workspace_ai_credits');
  if (error) {
    return assertDbOrFallback(error, () => devMemoryAiCreditStore.resetDueMonthly());
  }

  return data as MonthlyResetResult;
}

export async function recordCreditTopup(
  params: {
    workspaceId: string;
    idempotencyKey: string;
    credits: number;
    tier?: 'topup' | 'refund' | 'adjustment';
    userId?: string | null;
  },
  opts?: AiCreditEngineOptions
): Promise<TopupCreditsResult> {
  if (opts?.memoryStore) {
    return opts.memoryStore.topup(params);
  }

  const admin = resolveSupabaseAdmin(opts);
  if (!admin) {
    return devMemoryAiCreditStore.topup(params);
  }

  const { data, error } = await admin.rpc('apply_workspace_ai_credit_topup', {
    p_workspace_id: params.workspaceId,
    p_idempotency_key: params.idempotencyKey,
    p_credits: params.credits,
    p_tier: params.tier || 'topup',
    p_user_id: params.userId || null,
  });

  if (error) {
    return assertDbOrFallback(error, () => devMemoryAiCreditStore.topup(params));
  }

  return data as TopupCreditsResult;
}
