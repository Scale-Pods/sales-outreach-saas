import { createAdminClient } from './supabase/admin';

export interface CreditWalletSummary {
  workspace_id: string;
  balance: number;
  lifetime_purchased: number;
  lifetime_used: number;
  updated_at: string;
}

export class InsufficientCreditsError extends Error {
  status = 402;
  code = 'insufficient_credits';
  available: number;
  required: number;

  constructor(available: number, required: number) {
    super(`Insufficient credits: ${available} available, ${required} required.`);
    this.available = available;
    this.required = required;
  }
}

export async function ensureWorkspaceWallet(workspaceId: string): Promise<CreditWalletSummary> {
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from('workspace_credit_wallets')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (existing) return existing as CreditWalletSummary;

  const { data: created, error } = await admin
    .from('workspace_credit_wallets')
    .insert({
      workspace_id: workspaceId,
      balance: 500,
      lifetime_purchased: 500,
      lifetime_used: 0,
    })
    .select('*')
    .single();

  if (error) {
    // Handle concurrent creation race
    const { data: retry } = await admin
      .from('workspace_credit_wallets')
      .select('*')
      .eq('workspace_id', workspaceId)
      .single();
    if (retry) return retry as CreditWalletSummary;
    throw new Error(`Failed initializing credit wallet: ${error.message}`);
  }

  return created as CreditWalletSummary;
}

/**
 * Atomically deducts credits using optimistic balance check (`gte('balance', amount)`).
 */
export async function deductWorkspaceCredits(
  workspaceId: string,
  userId: string | null,
  amount: number,
  reason: string,
  referenceId?: string | null,
  metadata: Record<string, unknown> = {}
): Promise<{ balanceAfter: number }> {
  if (amount <= 0) {
    const wallet = await ensureWorkspaceWallet(workspaceId);
    return { balanceAfter: wallet.balance };
  }

  const admin = createAdminClient();
  const wallet = await ensureWorkspaceWallet(workspaceId);

  if (wallet.balance < amount) {
    throw new InsufficientCreditsError(wallet.balance, amount);
  }

  const nextBalance = wallet.balance - amount;
  const nextUsed = (wallet.lifetime_used || 0) + amount;

  const { data: updated, error } = await admin
    .from('workspace_credit_wallets')
    .update({
      balance: nextBalance,
      lifetime_used: nextUsed,
      updated_at: new Date().toISOString(),
    })
    .eq('workspace_id', workspaceId)
    .gte('balance', amount)
    .eq('balance', wallet.balance)
    .select('balance')
    .maybeSingle();

  if (error) {
    throw new Error(`Credit deduction failed: ${error.message}`);
  }
  if (!updated) {
    const fresh = await ensureWorkspaceWallet(workspaceId);
    throw new InsufficientCreditsError(fresh.balance, amount);
  }

  await admin.from('credit_transactions').insert({
    workspace_id: workspaceId,
    user_id: userId || null,
    type: 'deduct',
    amount,
    balance_after: updated.balance,
    reason,
    reference_id: referenceId || null,
    metadata,
  });

  return { balanceAfter: updated.balance };
}

export async function refundWorkspaceCredits(
  workspaceId: string,
  amount: number,
  reason: string,
  referenceId?: string | null,
  metadata: Record<string, unknown> = {}
): Promise<{ balanceAfter: number }> {
  if (amount <= 0) {
    const wallet = await ensureWorkspaceWallet(workspaceId);
    return { balanceAfter: wallet.balance };
  }

  const admin = createAdminClient();
  const wallet = await ensureWorkspaceWallet(workspaceId);
  const nextBalance = wallet.balance + amount;
  const nextUsed = Math.max(0, (wallet.lifetime_used || 0) - amount);

  const { data: updated, error } = await admin
    .from('workspace_credit_wallets')
    .update({
      balance: nextBalance,
      lifetime_used: nextUsed,
      updated_at: new Date().toISOString(),
    })
    .eq('workspace_id', workspaceId)
    .select('balance')
    .single();

  if (error || !updated) {
    throw new Error(`Credit refund failed: ${error?.message}`);
  }

  await admin.from('credit_transactions').insert({
    workspace_id: workspaceId,
    user_id: null,
    type: 'refund',
    amount,
    balance_after: updated.balance,
    reason,
    reference_id: referenceId || null,
    metadata,
  });

  return { balanceAfter: updated.balance };
}
