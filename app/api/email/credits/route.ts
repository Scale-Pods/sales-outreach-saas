import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getWorkspaceCreditBalance } from '@/lib/ai/core/credits';
import { allowanceWindow, type CycleSubscription } from '@/lib/email/billing/cycle';
import { SUBSCRIPTION_CYCLE_COLUMNS } from '@/lib/email/billing/plan-credits';
import { creditsPerLead, creditsPerUnit, getCreditMarkup, monthlyCreditsForPlan, CREDITS_PER_USD } from '@/lib/credits/pricing';

export const dynamic = 'force-dynamic';

const FEATURE_LABELS: Record<string, string> = {
  'email.reply_agent': 'AI reply agent',
  'email.reply_draft': 'AI reply draft',
  'email.reply_classifier': 'Reply sorting',
  'email.decision': 'Reply decision',
  'email.polish': 'Polish reply',
  'email.deliverability': 'Deliverability check',
  'email.transcribe': 'Voice note transcription',
  'email.ops_agent': 'AI assistant',
  'whatsapp.reply': 'WhatsApp AI reply',
  'whatsapp.polish': 'WhatsApp polish',
  'whatsapp.test_chat': 'WhatsApp test chat',
  'whatsapp.variable': 'WhatsApp campaign line',
  'whatsapp.copy_check': 'WhatsApp template check',
  'leads.search': 'Lead search',
  'leads.enrich': 'Contact reveal',
};

function labelFor(row: any): string {
  if (row.feature === 'admin.adjustment' || String(row.idempotency_key || '').startsWith('admin_adjust:')) {
    return 'Adjusted by ScalePods support';
  }
  if (row.feature && FEATURE_LABELS[row.feature]) return FEATURE_LABELS[row.feature];
  if (row.model === 'reoon-power') return 'Email verification';
  if (row.tier === 'monthly_reset') return 'Monthly credits';
  if (row.tier === 'topup') return 'Top-up';
  if (row.tier === 'refund') return 'Refund';
  if (row.tier === 'adjustment') return 'Plan change';
  if (row.tier === 'metered_agent' || row.tier === 'free_chat') return 'AI copilot';
  return row.feature || row.tier || 'Credits';
}

/**
 * The workspace's one credit balance (public.workspace_ai_credits) and recent movements.
 * `wallet` keeps the shape older screens read (balance, lifetime_used) so they keep working.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const admin = createAdminClient();

    const { data: sub } = await admin
      .from('workspace_subscriptions')
      .select(SUBSCRIPTION_CYCLE_COLUMNS)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    const balance = await getWorkspaceCreditBalance(workspace.id, monthlyCreditsForPlan((sub as any)?.plan_slug || 'free'));

    // "This month" is the billing period: from the last renewal, or the account's monthly anniversary.
    const { data: ws } = await admin.from('workspaces').select('created_at').eq('id', workspace.id).maybeSingle();
    const cycle = allowanceWindow(sub as CycleSubscription | null, (ws as any)?.created_at);
    const [{ data: recent }, { data: monthRows }] = await Promise.all([
      admin
        .from('ai_credit_ledger')
        .select('*')
        .eq('workspace_id', workspace.id)
        .neq('status', 'reserved')
        .order('created_at', { ascending: false })
        .limit(20),
      admin
        .from('ai_credit_ledger')
        .select('credits_delta')
        .eq('workspace_id', workspace.id)
        .eq('status', 'settled')
        .lt('credits_delta', 0)
        .gte('created_at', cycle.start.toISOString())
        .limit(10000),
    ]);
    const usedThisMonth =
      Math.round((monthRows || []).reduce((s: number, r: any) => s - Number(r.credits_delta || 0), 0) * 100) / 100;

    const transactions = (recent || [])
      .filter((r: any) => Number(r.credits_delta || 0) !== 0)
      .map((r: any) => {
        const delta = Number(r.credits_delta || 0);
        return {
          id: r.id,
          reason: labelFor(r),
          type: delta < 0 ? 'deduct' : r.tier === 'refund' ? 'refund' : 'grant',
          amount: Math.abs(delta),
          created_at: r.created_at,
        };
      });

    return NextResponse.json({
      success: true,
      wallet: {
        workspace_id: workspace.id,
        balance: balance.available,
        reserved: balance.reserved,
        monthly_allowance: balance.monthly_allowance,
        used_this_month: usedThisMonth,
        lifetime_used: usedThisMonth,
        next_reset_at: cycle.end.toISOString(),
        renews_with_plan: cycle.paid,
      },
      rates: {
        credits_per_usd: CREDITS_PER_USD,
        markup: getCreditMarkup(),
        email_verification: creditsPerUnit('reoon_verify'),
        lead: {
          apollo: creditsPerLead('apollo'),
          hunter: creditsPerLead('hunter'),
          pdl: creditsPerLead('pdl'),
          prospeo: creditsPerLead('prospeo'),
          forager: creditsPerLead('forager'),
        },
        // Per page of people, at providers whose search has no free preview.
        search: {
          forager: creditsPerUnit('search_forager'),
          prospeo: creditsPerUnit('search_prospeo'),
        },
      },
      transactions,
    });
  } catch (err: any) {
    console.error('GET /api/email/credits error:', err);
    return safeApiError(err, { service: 'credits', action: 'handler_error', fallbackMessage: 'Failed loading credits', request });
  }
}
