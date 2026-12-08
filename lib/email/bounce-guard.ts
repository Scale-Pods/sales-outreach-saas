/**
 * Auto-Pause on High Bounce Rate (Deliverability & Domain Reputation Guard)
 * Evaluates hard bounce rates at both campaign and inbox levels against user-configured thresholds.
 */

import { createAdminClient } from './supabase/admin';
import { dispatchWebhookNonBlocking } from './supabase-webhooks';
import { recordAuditLog } from './audit-log';

export interface BounceGuardInput {
  totalSent: number;
  totalBounced: number;
  enabled: boolean;
  thresholdPct: number;
  minSends: number;
}

export interface BounceGuardDecision {
  shouldPause: boolean;
  bounceRatePct: number;
  totalSent: number;
  totalBounced: number;
  reason: string | null;
}

/**
 * Pure threshold evaluator for Bounce Guard checks (unit-testable).
 */
export function evaluateBounceGuardThreshold(input: BounceGuardInput): BounceGuardDecision {
  const { totalSent, totalBounced, enabled, thresholdPct, minSends } = input;
  const bounceRatePct =
    totalSent > 0 ? Number(((totalBounced / totalSent) * 100).toFixed(2)) : 0;

  if (!enabled || totalSent < minSends) {
    return {
      shouldPause: false,
      bounceRatePct,
      totalSent,
      totalBounced,
      reason: null,
    };
  }

  if (bounceRatePct > thresholdPct) {
    const reason = `Auto-paused: Hard bounce rate (${bounceRatePct.toFixed(
      1
    )}%) exceeded ${thresholdPct.toFixed(1)}% threshold (${totalBounced}/${totalSent} sends)`;
    return {
      shouldPause: true,
      bounceRatePct,
      totalSent,
      totalBounced,
      reason,
    };
  }

  return {
    shouldPause: false,
    bounceRatePct,
    totalSent,
    totalBounced,
    reason: null,
  };
}

/**
 * Evaluates campaign bounce statistics in Postgres and automatically pauses
 * the campaign if it breaches the user's configured bounce threshold.
 */
export async function evaluateAndEnforceCampaignBounceGuard(
  campaignId: string
): Promise<BounceGuardDecision & { campaignPaused: boolean }> {
  const admin = createAdminClient();

  const { data: campaign } = await admin
    .from('campaigns')
    .select(
      'id, workspace_id, name, status, auto_pause_on_high_bounce, bounce_rate_threshold, auto_pause_bounce_rate, min_sends_before_bounce_check'
    )
    .eq('id', campaignId)
    .maybeSingle();

  if (!campaign) {
    return {
      shouldPause: false,
      bounceRatePct: 0,
      totalSent: 0,
      totalBounced: 0,
      reason: null,
      campaignPaused: false,
    };
  }

  const [sentRes, bouncedRes] = await Promise.all([
    admin
      .from('campaign_leads')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaign.id)
      .or('sent_at.not.is.null,status.in.(sent,replied,bounced,unsubscribed)'),
    admin
      .from('campaign_leads')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaign.id)
      .eq('status', 'bounced'),
  ]);

  const totalSent = sentRes.count || 0;
  const totalBounced = bouncedRes.count || 0;

  const thresholdPct = Number(
    campaign.bounce_rate_threshold ?? campaign.auto_pause_bounce_rate ?? 2.0
  );
  const minSends = Number(campaign.min_sends_before_bounce_check ?? 50);
  const enabled = campaign.auto_pause_on_high_bounce !== false;

  const configuredDecision = evaluateBounceGuardThreshold({
    totalSent,
    totalBounced,
    enabled,
    thresholdPct,
    minSends,
  });

  // Slice 26B hard safety net: auto-pause campaign at >= 5% hard-bounce rate with >= 10 sent leads
  const hardSafetyTriggered = enabled && totalSent >= 10 && configuredDecision.bounceRatePct >= 5.0;
  const decision: BounceGuardDecision =
    hardSafetyTriggered && !configuredDecision.shouldPause
      ? {
          shouldPause: true,
          bounceRatePct: configuredDecision.bounceRatePct,
          totalSent,
          totalBounced,
          reason: 'Auto-paused: campaign bounce rate exceeded 5%',
        }
      : configuredDecision;

  if (decision.shouldPause && decision.reason && campaign.status !== 'paused') {
    const nowIso = new Date().toISOString();
    await admin
      .from('campaigns')
      .update({
        status: 'paused',
        pause_reason: decision.reason,
        updated_at: nowIso,
      })
      .eq('id', campaign.id);

    await recordAuditLog({
      workspaceId: campaign.workspace_id,
      action: 'campaign.auto_paused_hard_bounce',
      resourceType: 'campaign',
      resourceId: campaign.id,
      metadata: {
        campaign_name: campaign.name,
        pause_reason: decision.reason,
        bounce_rate: decision.bounceRatePct,
        total_sent: decision.totalSent,
        total_bounced: decision.totalBounced,
      },
    });

    dispatchWebhookNonBlocking(campaign.workspace_id, 'campaign.auto_paused', {
      campaign_id: campaign.id,
      campaign_name: campaign.name,
      pause_reason: decision.reason,
      bounce_rate: decision.bounceRatePct,
      total_sent: decision.totalSent,
      total_bounced: decision.totalBounced,
      timestamp: Date.now(),
    });

    return { ...decision, campaignPaused: true };
  }

  return { ...decision, campaignPaused: false };
}

/**
 * Evaluates per-inbox bounce rate and automatically pauses the inbox
 * if hard bounces exceed threshold above minimum sends.
 */
export async function evaluateAndEnforceInboxBounceGuard(
  emailAccountId: string,
  thresholdPct: number = 5.0,
  minSends: number = 10
): Promise<BounceGuardDecision & { inboxPaused: boolean }> {
  const admin = createAdminClient();

  const { data: account } = await admin
    .from('email_accounts')
    .select('id, workspace_id, email, is_active, auto_pause_on_high_bounce, consecutive_hard_bounces')
    .eq('id', emailAccountId)
    .maybeSingle();

  if (!account) {
    return {
      shouldPause: false,
      bounceRatePct: 0,
      totalSent: 0,
      totalBounced: 0,
      reason: null,
      inboxPaused: false,
    };
  }

  const [sentRes, bouncedRes] = await Promise.all([
    admin
      .from('campaign_leads')
      .select('id', { count: 'exact', head: true })
      .eq('assigned_account_id', account.id)
      .not('sent_at', 'is', null),
    admin
      .from('campaign_leads')
      .select('id', { count: 'exact', head: true })
      .eq('assigned_account_id', account.id)
      .eq('status', 'bounced'),
  ]);

  const totalSent = sentRes.count || 0;
  const totalBounced = bouncedRes.count || 0;
  const enabled = account.auto_pause_on_high_bounce !== false;
  const bounceRatePct =
    totalSent > 0 ? Number(((totalBounced / totalSent) * 100).toFixed(2)) : 0;

  const triggered =
    enabled &&
    ((account.consecutive_hard_bounces || 0) >= 3 ||
      (totalSent >= minSends && bounceRatePct >= thresholdPct));

  const decision: BounceGuardDecision = {
    shouldPause: triggered,
    bounceRatePct,
    totalSent,
    totalBounced,
    reason: triggered ? 'Auto-paused: hard bounce threshold exceeded' : null,
  };

  if (decision.shouldPause && decision.reason && account.is_active) {
    await admin
      .from('email_accounts')
      .update({
        is_active: false,
        status: 'paused',
        connection_status: 'paused',
        pause_reason: decision.reason,
        last_error: decision.reason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', account.id);

    await recordAuditLog({
      workspaceId: account.workspace_id,
      action: 'email_account.auto_paused_hard_bounce',
      resourceType: 'email_account',
      resourceId: account.id,
      metadata: {
        email: account.email,
        consecutive_hard_bounces: account.consecutive_hard_bounces || 0,
        bounce_rate: bounceRatePct,
        total_sent: totalSent,
        total_bounced: totalBounced,
        pause_reason: decision.reason,
      },
    });

    return { ...decision, inboxPaused: true };
  }

  return { ...decision, inboxPaused: false };
}
