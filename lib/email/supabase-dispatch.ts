/**
 * Supabase Sending Engine & Multi-Tenant Dispatch Worker for Scalepods
 *
 * Implements atomic lead claiming (FOR UPDATE SKIP LOCKED), inbox rotation,
 * per-account quota resets, jitter cooldowns, global DNC scrubbing,
 * same-thread follow-up headers, RFC 8058 unsubscribe headers,
 * and next-touch scheduling via computeNextSendAt.
 */

import { fetchAllRows } from './chunked-supabase';
import { pickAbWinners } from './ab-winner';
import { createAdminClient } from './supabase/admin';
import { decryptCredential } from './crypto';
import {
  computeNextSendAt,
  detectStepWindowConflict,
  getZonedParts,
  isWithinCampaignWindow,
  isWithinStepWindow,
  makeZonedDate,
  nextValidGlobalWindowStart,
  CampaignScheduleConfig,
  StepScheduleConfig,
} from './schedule-engine';
import { renderEmailTemplate } from './spintax';
import { resolveLeadTimezone, scheduleForLead } from './lead-timezone';
import {
  applyUnsubscribeBodyAndFooter,
  buildUnsubscribeUrl,
  formatListUnsubscribeHeader,
} from './unsubscribe';
import { renderSafeEmailTemplate } from './body-composer';
import { finishOutgoingBody, keepLineBreaks, storedCopy } from './outgoing-body';
import { isEmailSuppressed } from './suppression';
import { mayContact, type MayContact } from '@/lib/outreach/contact';
import { clientStore } from '@/lib/outreach/store';
import { getAppUrl } from './config';
import { getPublicLinkBase, isProductionRuntime } from './app-url';
import { sendEmailViaGmail } from './google';
import {
  ensureFreshGoogleAccessToken,
  GoogleReconnectRequiredError,
  isInvalidGrantError,
  markAccountNeedsReconnect,
} from './google-auth';
import { sendEmailViaSmtp } from './smtp-imap';
import { microsoftHostsFor, sendEmailViaMicrosoft } from './microsoft';
import { InternalAccountRecord, StepVariant } from './types';
import crypto from 'crypto';
import { recordWorkerStart, recordWorkerFinish } from './worker-heartbeats';
import {
  canDispatchForWorkspace,
  getDispatchInboxPolicyForWorkspace,
  getWorkspaceEntitlements,
  type WorkspaceEntitlements,
} from './billing/quotas';
import { checkCanSendEmails, incrementMonthlySends } from './quotas';
import { evaluateAndEnforceCampaignBounceGuard } from './bounce-guard';
import {
  classifyTransportError,
  computeWindowSafeBackoff,
  recordHardBounceAndEnforceKillSwitch,
  sanitizeTransportError,
} from './transport-resilience';
import {
  resolveDomainEsp,
  selectBestInboxForLead,
  computeEffectiveDailyLimit,
  isAccountPastJitterCooldown,
  resolveTouchTrackingFlags,
} from './esp-matcher';
import { logger } from './logger';
import { decodeHtmlUrl } from './html-url';
import { resolveCurrentStep, resolveNextStep } from './step-removal';
import { leaveSubsequencePatch } from './subsequence-state';
import { extractProviderCode, recordJobEvent, recordSendAttempt } from './ops-telemetry';

// Global dispatch mutex on globalThis to prevent overlapping background execution
const GLOBAL_DISPATCH_LOCK_KEY = '__scalepods_supabase_dispatch_lock__';

export interface DispatchPassResult {
  success: boolean;
  timestamp: string;
  processed: number;
  sent: number;
  skipped: number;
  failed: number;
  details: Array<{
    campaignId: string;
    campaignName: string;
    leadEmail?: string;
    action: string;
    reason?: string;
    messageId?: string | null;
  }>;
}

/**
 * Builds an InternalAccountRecord adapter from a Supabase email_accounts row
 */
export function buildInternalAccountRecord(account: any): InternalAccountRecord {
  const decrypted = decryptCredential(account.credentials_encrypted, account.key_version || 1);
  let parsedCreds: any = {};
  if (decrypted) {
    try {
      parsedCreds = JSON.parse(decrypted);
    } catch {
      parsedCreds = {};
    }
  }

  const isOAuth = account.provider === 'google_oauth';
  const isAppPassword = account.provider === 'google_app_password';
  const isMicrosoft = account.provider === 'microsoft_oauth';
  const msHosts = isMicrosoft ? microsoftHostsFor(parsedCreds.account_kind) : null;

  return {
    id: account.id,
    email: account.email,
    name: account.display_name || account.email.split('@')[0],
    picture: null,
    status: account.status || 'active',
    scope: parsedCreds.scope || null,
    auth_type: isOAuth
      ? 'oauth'
      : isMicrosoft
      ? 'microsoft_oauth'
      : isAppPassword
      ? 'app_password'
      : 'custom_imap_smtp',
    created_at: new Date(account.created_at).getTime(),
    updated_at: new Date(account.updated_at).getTime(),
    last_used_at: account.last_sent_at ? new Date(account.last_sent_at).getTime() : null,
    daily_send_limit: account.daily_send_limit || 30,
    emails_sent_today: account.emails_sent_today || 0,
    last_sent_at: account.last_sent_at ? new Date(account.last_sent_at).getTime() : null,
    quota_reset_at: account.quota_reset_at
      ? new Date(account.quota_reset_at).getTime()
      : Date.now() + 86400000,
    is_active_for_sending: Boolean(account.is_active),
    refresh_token: parsedCreds.refresh_token || '',
    access_token: parsedCreds.access_token || null,
    token_expiry: parsedCreds.expiry_date || null,
    app_password: parsedCreds.appPassword || parsedCreds.app_password || null,
    smtp_host: account.smtp_host || parsedCreds.smtp_host || (isAppPassword ? 'smtp.gmail.com' : msHosts?.smtpHost || null),
    smtp_port: account.smtp_port || parsedCreds.smtp_port || (isAppPassword ? 465 : msHosts?.smtpPort || null),
    smtp_user: parsedCreds.smtp_user || account.email,
    smtp_password: parsedCreds.smtp_pass || parsedCreds.appPassword || null,
    imap_host: account.imap_host || parsedCreds.imap_host || (isAppPassword ? 'imap.gmail.com' : msHosts?.imapHost || null),
    imap_port: account.imap_port || parsedCreds.imap_port || (isAppPassword ? 993 : msHosts?.imapPort || null),
    imap_user: parsedCreds.imap_user || account.email,
    imap_password: parsedCreds.imap_pass || parsedCreds.appPassword || null,
  };
}

/**
 * Rewrites HTML <a> tags with click-tracking links for non-exempt URLs.
 */
export async function rewriteHtmlLinksForTracking(
  html: string,
  opts: {
    baseUrl: string;
    workspaceId: string;
    campaignId: string;
    campaignLeadId: string;
    admin: any;
  }
): Promise<string> {
  const anchorRegex = /<a\b([^>]*?)href=(["'])(.*?)\2([^>]*)>/gi;
  const matches: Array<{ fullMatch: string; before: string; url: string; after: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(html)) !== null) {
    matches.push({
      fullMatch: match[0],
      before: match[1],
      url: match[3],
      after: match[4],
    });
  }

  if (matches.length === 0) return html;

  // Register every link in one insert. If the insert fails, send the original links:
  // a rewritten link whose token was never saved would lead nowhere.
  const planned: Array<{ fullMatch: string; newTag: string; row: Record<string, unknown> }> = [];
  for (const m of matches) {
    const rawUrl = m.url.trim();
    // Skip mailto, tel, anchors, and unsubscribe links
    if (
      rawUrl.startsWith('mailto:') ||
      rawUrl.startsWith('tel:') ||
      rawUrl.startsWith('#') ||
      rawUrl.includes('/api/email/unsubscribe') ||
      rawUrl.includes('/unsubscribe?token=') ||
      /\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\}/i.test(rawUrl) ||
      (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))
    ) {
      continue;
    }
    const clickToken = crypto.randomBytes(24).toString('base64url');
    // In HTML an address is written with "&amp;". The redirect needs the real address, or
    // everything after the first "&" (UTM tags, for example) arrives broken.
    const destinationUrl = decodeHtmlUrl(rawUrl);
    planned.push({
      fullMatch: m.fullMatch,
      newTag: `<a${m.before}href="${opts.baseUrl}/api/email/t/c/${clickToken}"${m.after}>`,
      row: {
        token: clickToken,
        workspace_id: opts.workspaceId,
        campaign_id: opts.campaignId,
        campaign_lead_id: opts.campaignLeadId,
        type: 'click',
        destination_url: destinationUrl,
      },
    });
  }
  if (planned.length === 0) return html;

  try {
    const { error } = await opts.admin.from('tracking_links').insert(planned.map((p) => p.row));
    if (error) {
      console.warn('[tracking] failed to register click tracking links; sending original links:', error.message || error);
      return html;
    }
  } catch (err) {
    console.warn('[tracking] failed to register click tracking links; sending original links:', err);
    return html;
  }

  let rewritten = html;
  // A function, so "$&" or "$1" inside a link is never read as a replacement pattern.
  for (const p of planned) rewritten = rewritten.replace(p.fullMatch, () => p.newTag);
  return rewritten;
}

/**
 * Resolves template tags ({{first_name}}, {{first_name | "there"}}, {{company}}, etc.) and Spintax
 */
export function renderTemplate(template: string, lead: any, sender?: any): string {
  return renderEmailTemplate(template, lead, sender);
}

/**
 * Weighted random variant picker
 */
export function pickVariant(variants: any[]): any {
  if (!variants || variants.length === 0) {
    return {
      id: 'default',
      subject: '',
      body: '',
      weight: 100,
    };
  }
  if (variants.length === 1) return variants[0];

  // A missing / invalid weight defaults to 50. An explicit 0 turns the variant off,
  // unless every variant is 0, in which case they share traffic equally.
  const weightOf = (v: any): number => {
    const n = Number(v?.weight);
    if (v?.weight === null || v?.weight === undefined || v?.weight === '' || !Number.isFinite(n)) return 50;
    return n > 0 ? n : 0;
  };
  const weights = variants.map(weightOf);
  const allZero = weights.every((w) => w === 0);
  const effective = allZero ? weights.map(() => 1) : weights;
  const totalWeight = effective.reduce((sum, w) => sum + w, 0);
  let randomVal = Math.random() * totalWeight;

  for (let i = 0; i < variants.length; i++) {
    const weight = effective[i];
    if (weight <= 0) continue;
    if (randomVal < weight) {
      return variants[i];
    }
    randomVal -= weight;
  }

  return variants[effective.findIndex((w) => w > 0)] ?? variants[0];
}

/**
 * Checks whether current time is within campaign's sending window & days (delegated to schedule-engine)
 */
export { isWithinCampaignWindow };

/**
 * Saves a timezone worked out from the lead's location data (country, city,
 * custom fields...) so the lead views show it and later ticks don't redo the
 * work. Best effort: a database without migration 064 just skips it.
 */
async function cacheInferredLeadTimezone(admin: any, lead: Record<string, any>): Promise<void> {
  const resolved = resolveLeadTimezone(lead);
  if (!resolved || !lead?.id) return;
  try {
    const patch: Record<string, any> = { timezone: resolved.timezone, timezone_source: resolved.source };
    if (!lead.country && resolved.country) patch.country = resolved.country;
    const { error } = await admin.from('leads').update(patch).eq('id', lead.id).is('timezone', null);
    if (error) return;
    lead.timezone = resolved.timezone;
    lead.timezone_source = resolved.source;
  } catch (_) {}
}

export interface DispatchDryRunContext {
  account: any;
  internalAccount: InternalAccountRecord;
  campaign: any;
  step: any;
  lead: any;
  claimedLead: any;
  to: string;
  subject: string;
  body: string;
  isHtml: boolean;
  threadId: string | null;
  inReplyTo: string | null;
  references: string | null;
  listUnsubscribe: string | null;
  listUnsubscribePost: string | null;
}

export interface RunDispatchPassOptions {
  nowOverride?: Date;
  deadlineMs?: number;
  correlationId?: string;
  targetCampaignId?: string;
  oauthClientOverride?: any;
  dryRunTransport?: (
    ctx: DispatchDryRunContext
  ) => Promise<{ messageId?: string; threadId?: string }>;
}

function escapeHtmlBasic(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function appendComplianceFooter(params: {
  body: string;
  isHtml: boolean;
  physicalAddress: string;
  unsubscribeUrl: string;
}): string {
  const addr = (params.physicalAddress || '').trim();
  const hasUnsubAlready = params.body.includes('/api/email/unsubscribe');
  if (!addr && hasUnsubAlready) return params.body;

  if (params.isHtml) {
    const parts: string[] = [];
    if (addr) parts.push(`<div>${escapeHtmlBasic(addr)}</div>`);
    if (params.unsubscribeUrl && !hasUnsubAlready) {
      parts.push(
        `<div>If you prefer not to receive future emails, <a href="${params.unsubscribeUrl}" style="color:#71717a;text-decoration:underline;">unsubscribe here</a>.</div>`
      );
    }
    if (parts.length === 0) return params.body;
    const footerHtml = `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e4e4e7;color:#71717a;font-size:11px;line-height:1.5;">${parts.join('')}</div>`;
    return `${params.body}${footerHtml}`;
  }

  const lines: string[] = [];
  if (addr) lines.push(addr);
  if (params.unsubscribeUrl && !hasUnsubAlready) {
    lines.push(`Unsubscribe: ${params.unsubscribeUrl}`);
  }
  if (lines.length === 0) return params.body;
  return `${params.body}\n\n--\n${lines.join('\n')}`;
}

/**
 * Runs one dispatch cycle across active Supabase campaigns
 */
export async function runDispatchPass(
  targetWorkspaceId?: string,
  options?: RunDispatchPassOptions
): Promise<DispatchPassResult> {
  const correlationId = options?.correlationId || crypto.randomUUID();
  const now = options?.nowOverride ? new Date(options.nowOverride) : new Date();
  const nowTs = now.getTime();
  const nowIso = now.toISOString();

  const result: DispatchPassResult = {
    success: true,
    timestamp: nowIso,
    processed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    details: [],
  };

  // Every email carries an unsubscribe link (and usually tracking links). If they would
  // point at localhost, recipients can't unsubscribe, so in production we send nothing.
  const linkBase = getPublicLinkBase();
  if (!linkBase.reachable) {
    if (isProductionRuntime()) {
      console.error(`[dispatch] Not sending: ${linkBase.problem}`);
      result.success = false;
      result.details.push({
        campaignId: 'system',
        campaignName: 'system',
        action: 'skipped',
        reason: linkBase.problem || 'Public app address is not reachable',
      });
      return result;
    }
    if (!(globalThis as any).__scalepodsLinkBaseWarned) {
      (globalThis as any).__scalepodsLinkBaseWarned = true;
      console.warn(`[dispatch] ${linkBase.problem} (allowed outside production for local testing)`);
    }
  }

  // Mutex lock
  if ((globalThis as any)[GLOBAL_DISPATCH_LOCK_KEY]) {
    result.details.push({
      campaignId: 'system',
      campaignName: 'system',
      action: 'skipped',
      reason: 'Concurrent dispatch cycle in progress',
    });
    return result;
  }

  (globalThis as any)[GLOBAL_DISPATCH_LOCK_KEY] = true;
  await recordWorkerStart('dispatch_worker');
  let dispatchError: string | null = null;

  try {
    const admin = createAdminClient();
    // Looked up once per pass, not once per email.
    const workspaceAddressCache = new Map<string, Promise<string>>();
    const trackingDomainCache = new Map<string, Promise<string | null>>();
    // Plan/entitlements per workspace, read once per pass instead of twice per campaign.
    // Safe to reuse within a pass: the monthly send quota is re-checked before every send.
    const entitlementsCache = new Map<string, Promise<WorkspaceEntitlements>>();
    const entitlementsFor = (workspaceId: string) => {
      let p = entitlementsCache.get(workspaceId);
      if (!p) {
        p = getWorkspaceEntitlements(workspaceId);
        // Don't keep a failed read; the next campaign retries.
        p.catch(() => entitlementsCache.delete(workspaceId));
        entitlementsCache.set(workspaceId, p);
      }
      return p;
    };

    // 1. Quota Reset: Reset daily counts for email_accounts whose quota has expired
    let resetQuery = admin
      .from('email_accounts')
      .update({
        emails_sent_today: 0,
        quota_reset_at: new Date(nowTs + 86400000).toISOString(),
        updated_at: nowIso,
      })
      .lte('quota_reset_at', nowIso);

    if (targetWorkspaceId) {
      resetQuery = resetQuery.eq('workspace_id', targetWorkspaceId);
    }
    await resetQuery;

    // 2. Fetch Active Campaigns
    // Paged: one select returns at most 1,000 rows (PostgREST max-rows) in a
    // stable order, so past 1,000 active campaigns platform-wide the rest never sent.
    const buildCampQuery = () => {
      let campQuery = admin
        .from('campaigns')
        .select('*')
        .eq('status', 'active');
      if (targetWorkspaceId) {
        campQuery = campQuery.eq('workspace_id', targetWorkspaceId);
      }
      if (options?.targetCampaignId) {
        campQuery = campQuery.eq('id', options.targetCampaignId);
      }
      return campQuery;
    };

    const campRead = await fetchAllRows<any>(buildCampQuery, { maxRows: 50_000 });
    // WhatsApp campaigns share the table and are sent by lib/whatsapp/campaigns.ts
    const campaigns = campRead.rows.filter((c: any) => (c?.channel ?? 'email') === 'email');
    const campErr = campRead.error;
    if (campErr) {
      throw new Error(`Failed to query active campaigns: ${campErr.message}`);
    }

    if (!campaigns || campaigns.length === 0) {
      return result;
    }

    // Shuffle so that, when a tick runs out of time, the same campaigns are not always
    // the ones left behind (the query has no ORDER BY and returns a stable order).
    for (let i = campaigns.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [campaigns[i], campaigns[j]] = [campaigns[j], campaigns[i]];
    }

    // 3. Process each active campaign independently so one workspace/campaign error cannot halt others
    for (const campaign of campaigns) {
      if (options?.deadlineMs && Date.now() >= options.deadlineMs - 2_000) {
        logger.warn({
          service: 'dispatch',
          action: 'deadline_reached',
          correlation_id: options.correlationId || null,
          workspace_id: campaign.workspace_id,
          campaign_id: campaign.id,
        });
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'deferred_deadline_headroom',
          reason: 'Stopped cleanly before cron function deadline',
        });
        break;
      }

      try {
      // Most passes have nothing to send. Then the plan, step, inbox and bounce reads below are skipped.
      // A campaign with no lead left at all goes on, so that it is still marked completed.
      const openLeads = () =>
        admin
          .from('campaign_leads')
          .select('id', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id)
          .in('status', ['pending', 'queued']);
      const due = await openLeads().or(`next_send_at.is.null,next_send_at.lte.${nowIso}`);
      if (!due.error && due.count === 0) {
        const left = await openLeads();
        if (!left.error && (left.count || 0) > 0) {
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            action: 'skipped_nothing_due',
            reason: 'No lead is due yet',
          });
          continue;
        }
      }

      // Pre-dispatch Bounce Guard check
      try {
        const bounceCheck = await evaluateAndEnforceCampaignBounceGuard(campaign.id);
        if (bounceCheck.campaignPaused) {
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            action: 'auto_paused_high_bounce',
            reason: bounceCheck.reason || 'Bounce threshold exceeded',
          });
          continue;
        }
      } catch (_) {}

      // Billing / Plan Quota & Halted Subscription Guard
      try {
        const billingGate = await canDispatchForWorkspace(campaign.workspace_id, entitlementsFor(campaign.workspace_id));
        if (!billingGate.allowed) {
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            action: 'skipped_billing_quota',
            reason: billingGate.reason || 'Billing quota or halted subscription',
          });
          continue;
        }
      } catch (_) {}

      // Fetch campaign steps first so Exact Date & Time steps are handled accurately
      const { data: steps, error: stepsErr } = await admin
        .from('campaign_steps')
        .select('*')
        .eq('campaign_id', campaign.id)
        .order('step_order', { ascending: true });

      if (stepsErr || !steps || steps.length === 0) {
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'skipped_no_steps',
          reason: 'Campaign has no configured steps',
        });
        continue;
      }

      // Check campaign start_date / end_date bounds in campaign timezone
      const tzParts = getZonedParts(now, campaign.timezone || 'Asia/Kolkata');
      const localDateStr = `${tzParts.year}-${String(tzParts.month).padStart(2, '0')}-${String(tzParts.day).padStart(2, '0')}`;
      if (campaign.start_date && localDateStr < String(campaign.start_date).slice(0, 10)) {
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'skipped_before_start_date',
          reason: `Campaign scheduled to start on ${String(campaign.start_date).slice(0, 10)} (${campaign.timezone})`,
        });
        continue;
      }
      if (campaign.end_date && localDateStr > String(campaign.end_date).slice(0, 10)) {
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'skipped_after_end_date',
          reason: `Campaign ended on ${String(campaign.end_date).slice(0, 10)} (${campaign.timezone})`,
        });
        continue;
      }

      // Check campaign-level daily_limit in campaign timezone
      const campaignDailyLimit =
        campaign.daily_limit !== null && campaign.daily_limit !== undefined
          ? Number(campaign.daily_limit)
          : null;
      let campaignSentToday = 0;
      if (campaignDailyLimit && Number.isFinite(campaignDailyLimit) && campaignDailyLimit > 0) {
        const localDayStartIso = makeZonedDate(
          tzParts.year,
          tzParts.month,
          tzParts.day,
          0,
          0,
          campaign.timezone || 'Asia/Kolkata'
        ).toISOString();
        const { count: sentTodayCount } = await admin
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('workspace_id', campaign.workspace_id)
          .eq('campaign_id', campaign.id)
          .eq('direction', 'outbound')
          .gte('received_at', localDayStartIso);
        campaignSentToday = sentTodayCount || 0;
        if (campaignSentToday >= campaignDailyLimit) {
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            action: 'skipped_campaign_daily_limit',
            reason: `Campaign daily limit reached (${campaignSentToday}/${campaignDailyLimit})`,
          });
          continue;
        }
      }

      // "New leads per day": once that many first emails went out today, only follow-ups are sent.
      const newLeadCap = Number(campaign.new_leads_per_day) > 0 ? Number(campaign.new_leads_per_day) : null;
      let newLeadsToday = 0;
      if (newLeadCap) {
        const { count, error: newCountErr } = await admin
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('workspace_id', campaign.workspace_id)
          .eq('campaign_id', campaign.id)
          .eq('direction', 'outbound')
          .is('sent_by_user_id', null)
          .is('in_reply_to', null)
          .gte(
            'received_at',
            makeZonedDate(tzParts.year, tzParts.month, tzParts.day, 0, 0, campaign.timezone || 'Asia/Kolkata').toISOString()
          );
        // If today's count can't be read, start no new leads rather than go over the cap.
        newLeadsToday = newCountErr ? newLeadCap : count || 0;
      }

      // Check sending schedule window & days unless campaign has an exact step explicitly allowed outside Global Window
      const hasDueExactStep = steps.some(
        (s: any) =>
          s.schedule_mode === 'exact' &&
          s.respect_global_window === false &&
          s.exact_send_at &&
          new Date(s.exact_send_at).getTime() <= nowTs
      );
      // Lead-timezone campaigns can't be judged by one clock: some leads may be
      // inside their own window while the campaign timezone is outside it. Each
      // lead is checked against its own clock below instead.
      if (campaign.send_in_lead_timezone !== true && !isWithinCampaignWindow(campaign, now) && !hasDueExactStep) {
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'skipped_outside_schedule_window',
          reason: `Current time is outside window (${campaign.send_window_start}-${campaign.send_window_end} ${campaign.timezone})`,
        });
        continue;
      }

      // Fetch assigned inboxes for rotation
      const { data: assignedLinks } = await admin
        .from('campaign_accounts')
        .select('email_account_id, email_accounts(*)')
        .eq('campaign_id', campaign.id);

      // Only this workspace's own mailboxes, whatever the campaign's rows say.
      const rawAssignedAccounts = (assignedLinks || [])
        .map((l: any) => l.email_accounts)
        .filter((a: any) => a && a.workspace_id === campaign.workspace_id);

      if (rawAssignedAccounts.length === 0) {
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'skipped_no_inboxes',
          reason: 'No connected mailboxes assigned to this campaign',
        });
        continue;
      }

      // Runtime Over-Limit Inbox Cap: only oldest N inboxes within current plan limit may dispatch
      let assignedAccounts = rawAssignedAccounts;
      try {
        const inboxPolicy = await getDispatchInboxPolicyForWorkspace(
          campaign.workspace_id,
          entitlementsFor(campaign.workspace_id)
        );
        if (inboxPolicy.allowedAccountIds) {
          assignedAccounts = rawAssignedAccounts.filter((a: any) =>
            inboxPolicy.allowedAccountIds!.has(a.id)
          );
          if (assignedAccounts.length === 0) {
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              action: 'skipped_inboxes_over_plan_limit',
              reason: `Assigned inboxes exceed active plan limit (${inboxPolicy.maxInboxes}); paused extra inboxes until upgrade.`,
            });
            continue;
          }
        }
      } catch (_) {}

      // Stop testing a step once one version is clearly ahead (when the campaign asks for that).
      await pickAbWinners(admin, campaign, steps as any[], nowIso);

      // Claim eligible leads until rate limit or no pending leads
      let claimedCount = 0;
      const maxBatchPerCampaign = 10;

      while (claimedCount < maxBatchPerCampaign) {
        if (
          campaignDailyLimit &&
          Number.isFinite(campaignDailyLimit) &&
          campaignDailyLimit > 0 &&
          campaignSentToday >= campaignDailyLimit
        ) {
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            action: 'skipped_campaign_daily_limit',
            reason: `Campaign daily limit reached (${campaignSentToday}/${campaignDailyLimit})`,
          });
          break;
        }

        let claimedLead: any = null;
        let claimErr: any = null;

        if (newLeadCap && newLeadsToday >= newLeadCap) {
          const followUp = await claimNextFollowUp(admin, campaign.id, nowTs, nowIso);
          claimErr = followUp.error;
          claimedLead = followUp.lead;
        } else if (options?.nowOverride) {
          // Deterministic time-travel claim matching SQL RPC eligibility against `nowIso`
          const { data: candidates, error: candErr } = await admin
            .from('campaign_leads')
            .select('*')
            .eq('campaign_id', campaign.id)
            .eq('status', 'pending')
            .or(`next_send_at.is.null,next_send_at.lte.${nowIso}`)
            .order('next_send_at', { ascending: true, nullsFirst: true })
            .order('created_at', { ascending: true })
            .limit(1);

          claimErr = candErr;
          const candidateRow = candidates?.[0];
          if (candidateRow) {
            const { data: lockedRows, error: lockErr } = await admin
              .from('campaign_leads')
              .update({
                status: 'queued',
                dispatch_lock_until: new Date(nowTs + 5 * 60_000).toISOString(),
                updated_at: nowIso,
              })
              .eq('id', candidateRow.id)
              .eq('status', 'pending')
              .select('*');
            claimErr = lockErr;
            claimedLead = lockedRows?.[0] || null;
          }
        } else {
          // Atomic claim via RPC
          const { data: claimedRows, error: rpcErr } = await admin.rpc(
            'claim_next_campaign_lead',
            { p_campaign_id: campaign.id }
          );
          claimErr = rpcErr;
          claimedLead = claimedRows?.[0] || null;
        }

        if (claimErr) {
          console.error('claim_next_campaign_lead error:', claimErr);
          break;
        }

        if (!claimedLead) {
          // Check if campaign is completed (no more pending or queued leads exist)
          const { count: pendingCount } = await admin
            .from('campaign_leads')
            .select('*', { count: 'exact', head: true })
            .eq('campaign_id', campaign.id)
            .in('status', ['pending', 'queued']);

          if (pendingCount === 0) {
            await admin
              .from('campaigns')
              .update({ status: 'completed', updated_at: nowIso })
              .eq('id', campaign.id);

            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              action: 'completed',
              reason: 'All leads completed sequence touches',
            });
          }
          break;
        }

        claimedCount++;
        result.processed++;

        // Fetch lead profile from leads directory
        const { data: leadData } = await admin
          .from('leads')
          .select('*')
          .eq('id', claimedLead.lead_id)
          .eq('workspace_id', campaign.workspace_id)
          .single();

        if (!leadData) {
          await admin
            .from('campaign_leads')
            .update({
              status: 'failed',
              dispatch_lock_until: null,
              last_error: 'Lead record missing from directory',
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);
          result.failed++;
          continue;
        }

        // WhatsApp-only leads (a phone number, no email) can't get an email step.
        if (!leadData.email || !String(leadData.email).includes('@')) {
          await admin
            .from('campaign_leads')
            .update({
              status: 'failed',
              dispatch_lock_until: null,
              last_error: 'Lead has no email address (WhatsApp-only lead)',
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);
          result.failed++;
          continue;
        }

        const leadEmail = leadData.email.toLowerCase().trim();
        const leadDomain = leadEmail.split('@')[1] || '';

        // The send window and days for this lead: its own timezone when the
        // campaign sends in each lead's local time and the lead's is known,
        // otherwise the campaign timezone (unchanged behaviour).
        const leadSchedule = scheduleForLead(campaign, leadData);
        const leadCampaign = { ...campaign, ...leadSchedule };
        if (leadSchedule.usesLeadTimezone && !leadData.timezone) {
          await cacheInferredLeadTimezone(admin, leadData);
        }

        // DNC Scrubbing: Check active workspace suppression (respecting resubscribed_at)
        const blocklistHit = await isEmailSuppressed(admin, campaign.workspace_id, leadEmail, { strict: true });

        if (blocklistHit) {
          await admin
            .from('campaign_leads')
            .update({
              status: 'unsubscribed',
              crm_status: 'unsubscribe',
              unsubscribed_at: blocklistHit.unsubscribed_at || nowIso,
              next_send_at: null,
              dispatch_lock_until: null,
              last_error: 'suppressed: unsubscribed',
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);

          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'skipped_blocklist',
            reason: 'suppressed: unsubscribed',
          });
          continue;
        }

        // Pre-Send Deliverability Gate: Skip Invalid / Disposable / Spamtrap / Disabled Leads when skip_invalid_leads !== false
        const vStatus = leadData.verification_status;
        if (
          campaign.skip_invalid_leads !== false &&
          (vStatus === 'invalid' ||
            vStatus === 'disposable' ||
            vStatus === 'spamtrap' ||
            vStatus === 'disabled')
        ) {
          await admin
            .from('campaign_leads')
            .update({
              status: 'failed',
              dispatch_lock_until: null,
              last_error: `Skipped: ${vStatus} email`,
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);

          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
              leadEmail,
              action: 'skipped_invalid_verification',
              reason: `Lead verification status is ${vStatus}`,
            });
            continue;
        }

        // The rules every channel shares: opted out on any channel, replied, taken over, paused,
        // today's limit. A follow-up written for someone who replied only stops on a later reply.
        let may: MayContact;
        try {
          may = await mayContact(clientStore(admin), {
            workspaceId: campaign.workspace_id,
            channel: 'email',
            leadId: claimedLead.lead_id,
            email: leadEmail,
            enrolledAt:
              claimedLead.subsequence_id && claimedLead.replied_at
                ? new Date(Date.parse(claimedLead.replied_at) + 1000).toISOString()
                : claimedLead.created_at,
            stopOnReply: campaign.stop_on_reply,
            outreachId: campaign.outreach_id,
            timezone: campaign.timezone,
            now,
          });
        } catch (checkErr: any) {
          // Not knowing whether they may be contacted, nothing is sent.
          console.error('[dispatch] may contact:', checkErr?.message);
          may = { ok: false, reason: 'paused', message: "Couldn't check whether this person may be emailed. It tries again in an hour." };
        }
        if (!may.ok) {
          const patch: Record<string, unknown> =
            may.reason === 'opted_out'
              ? { status: 'unsubscribed', unsubscribed_at: nowIso, next_send_at: null }
              : may.reason === 'replied'
                ? { status: 'replied', next_send_at: null }
                : may.reason === 'bad_address'
                  ? { status: 'failed', next_send_at: null }
                  : {
                      status: 'pending',
                      next_send_at: may.until ?? new Date(nowTs + (may.reason === 'paused' ? 1 : 24) * 3600_000).toISOString(),
                    };
          await admin
            .from('campaign_leads')
            .update({ ...patch, dispatch_lock_until: null, last_error: may.message, updated_at: nowIso })
            .eq('id', claimedLead.id)
            .eq('status', 'queued');
          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: `skipped_${may.reason}`,
            reason: may.message,
          });
          continue;
        }

        // Determine step (or active subsequence follow-up)
        let isSubsequenceDispatch = false;
        let currentStepOrder = claimedLead.current_step_order || 1;
        let currentStep: any = null;

        if (claimedLead.subsequence_id) {
          const { data: subseq } = await admin
            .from('campaign_subsequences')
            .select('*')
            .eq('id', claimedLead.subsequence_id)
            .eq('status', 'active')
            .maybeSingle();

          if (subseq) {
            isSubsequenceDispatch = true;
            currentStepOrder = Math.max(2, currentStepOrder);
            currentStep = {
              id: subseq.id,
              step_order: currentStepOrder,
              schedule_mode: 'relative',
              text_only: false,
              variants: [
                {
                  id: subseq.id,
                  label: subseq.name,
                  weight: 100,
                  subject: subseq.subject || '',
                  body: subseq.body,
                },
              ],
            };
          } else {
            // The subsequence was paused or deleted while this lead waited for it. A lead that
            // replied or finished the campaign must not get its last step a second time.
            const leavePatch = await leaveSubsequencePatch(admin, claimedLead, nowIso);
            if (leavePatch) {
              await admin.from('campaign_leads').update(leavePatch).eq('id', claimedLead.id);
              result.skipped++;
              result.details.push({
                campaignId: campaign.id,
                campaignName: campaign.name,
                leadEmail,
                action: 'skipped_subsequence_off',
                reason: 'The follow-up this lead was waiting for is paused or deleted',
              });
              continue;
            }
          }
        }

        if (!isSubsequenceDispatch) {
          // The step this lead waits for, or the next one when that step was removed.
          currentStep = resolveCurrentStep(steps as any[], currentStepOrder);
          if (!currentStep) {
            // Steps were removed and nothing is left for this lead: it is done.
            await admin
              .from('campaign_leads')
              .update({
                status: 'sent',
                next_send_at: null,
                dispatch_lock_until: null,
                subsequence_id: null,
                updated_at: nowIso,
              })
              .eq('id', claimedLead.id);
            result.skipped++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'skipped_no_step_left',
              reason: 'The step this lead was waiting for was removed; no steps are left',
            });
            continue;
          }
          currentStepOrder = currentStep.step_order;
        }

        // Belt-and-suspenders step-level timing gate:
        // 1) Exact Date & Time: never dispatch before targetTs, and hold until Global Window unless respect_global_window === false.
        if (currentStep.schedule_mode === 'exact' && currentStep.exact_send_at) {
          const targetTs = new Date(currentStep.exact_send_at).getTime();
          if (targetTs > nowTs) {
            await admin
              .from('campaign_leads')
              .update({
                status: 'pending',
                dispatch_lock_until: null,
                next_send_at: new Date(targetTs).toISOString(),
                updated_at: nowIso,
              })
              .eq('id', claimedLead.id);

            result.skipped++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'deferred_exact_time_pending',
              reason: `Scheduled for exact time ${new Date(targetTs).toISOString()}`,
            });
            continue;
          }
          if (currentStep.respect_global_window !== false && !isWithinCampaignWindow(leadCampaign, now)) {
            const heldUntil = nextValidGlobalWindowStart(now, leadCampaign);
            await admin
              .from('campaign_leads')
              .update({
                status: 'pending',
                dispatch_lock_until: null,
                next_send_at: heldUntil.toISOString(),
                updated_at: nowIso,
              })
              .eq('id', claimedLead.id);

            result.skipped++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'deferred_exact_outside_global_window',
              reason: `Held until next Global Dispatch Window (${leadSchedule.send_window_start}-${leadSchedule.send_window_end} ${leadSchedule.timezone}${leadSchedule.usesLeadTimezone ? ', lead local time' : ''})`,
            });
            continue;
          }
        } else if (
          currentStep.schedule_mode === 'window' &&
          (detectStepWindowConflict(currentStep, leadCampaign).hasConflict ||
            !isWithinStepWindow(currentStep, leadCampaign, now))
        ) {
          // 2) Defer if outside step/global intersection window
          const deferredNext = computeNextSendAt({
            step: {
              step_order: currentStep.step_order,
              schedule_mode: currentStep.schedule_mode,
              delay_days: 0,
              delay_hours: 0,
              delay_minutes: 0,
              allowed_days: currentStep.allowed_days,
              window_start: currentStep.window_start,
              window_end: currentStep.window_end,
            },
            campaign: {
              timezone: leadSchedule.timezone,
              send_days: leadSchedule.send_days,
              send_window_start: leadSchedule.send_window_start,
              send_window_end: leadSchedule.send_window_end,
            },
            referenceTime: now,
          });

          await admin
            .from('campaign_leads')
            .update({
              status: 'pending',
              dispatch_lock_until: null,
              next_send_at: deferredNext.toISOString(),
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);

          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'deferred_outside_step_window',
            reason: `Outside step window (${currentStep.window_start}-${currentStep.window_end} ${leadSchedule.timezone})`,
          });
          continue;
        } else if (currentStep.schedule_mode !== 'exact' && !isWithinCampaignWindow(leadCampaign, now)) {
          // 3) Revert lead cleanly to next Global Dispatch Window if outside window
          const heldUntil = nextValidGlobalWindowStart(now, leadCampaign);
          await admin
            .from('campaign_leads')
            .update({
              status: 'pending',
              dispatch_lock_until: null,
              next_send_at: heldUntil.toISOString(),
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);

          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'deferred_outside_global_window',
            reason: `Deferred until next Global Dispatch Window (${leadSchedule.send_window_start}-${leadSchedule.send_window_end} ${leadSchedule.timezone}${leadSchedule.usesLeadTimezone ? ', lead local time' : ''})`,
          });
          continue;
        }

        // Eligible Account Selection
        let selectedAccount: any = null;
        // First contact = nothing sent to this lead yet. That includes a lead put on a
        // subsequence before step 1 went out: it has no mailbox to stay on yet, so it
        // gets one picked like step 1 (otherwise it would wait for a pinned inbox forever).
        const isFirstContact = currentStepOrder === 1 || !claimedLead.assigned_account_id;

        if (isFirstContact) {
          // Resolve recipient ESP via cached MX lookup when ESP matching is enabled
          let targetEsp: 'google' | 'microsoft' | 'other' = (leadData.esp_type as any) || 'other';
          if (campaign.enable_esp_matching && leadDomain) {
            if (!leadData.esp_type) {
              targetEsp = await resolveDomainEsp(leadDomain, admin);
              await admin
                .from('leads')
                .update({ esp_type: targetEsp })
                .eq('id', leadData.id);
              leadData.esp_type = targetEsp;
            }
          }

          selectedAccount = selectBestInboxForLead({
            assignedAccounts,
            targetEsp,
            espMatchingEnabled: Boolean(campaign.enable_esp_matching),
            campaign,
            skipCooldownCheck: currentStep.schedule_mode === 'exact',
            nowTs,
          });
        } else {
          // Step 2+: MUST use pinned assigned_account_id to keep email thread consistent
          selectedAccount = assignedAccounts.find((a) => a.id === claimedLead.assigned_account_id);
          const pinnedCap = selectedAccount ? computeEffectiveDailyLimit(selectedAccount, nowTs) : 0;
          const pinnedUnavailable =
            !selectedAccount ||
            !selectedAccount.is_active ||
            (selectedAccount.status && !['connected', 'active'].includes(selectedAccount.status)) ||
            (selectedAccount.connection_status && selectedAccount.connection_status !== 'connected') ||
            (selectedAccount.emails_sent_today || 0) >= pinnedCap;
          // Follow-ups get the same spacing between sends as step 1 (exact-time steps excepted).
          const pinnedCoolingDown =
            !pinnedUnavailable &&
            currentStep.schedule_mode !== 'exact' &&
            !isAccountPastJitterCooldown(selectedAccount, campaign, nowTs);
          if (pinnedUnavailable || pinnedCoolingDown) {
            // Push this lead back a little so the next claim isn't the same lead again,
            // and keep going: other leads may use other mailboxes.
            const retryInMs = pinnedCoolingDown ? 2 * 60_000 : 30 * 60_000;
            await admin
              .from('campaign_leads')
              .update({
                status: 'pending',
                dispatch_lock_until: null,
                next_send_at: new Date(nowTs + retryInMs).toISOString(),
                updated_at: nowIso,
              })
              .eq('id', claimedLead.id);

            result.skipped++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: pinnedCoolingDown ? 'deferred_pinned_account_cooldown' : 'deferred_pinned_account_unavailable',
              reason: pinnedCoolingDown
                ? 'Follow-up waits for the gap between sends on its mailbox'
                : 'Pinned inbox for sequence follow-up is inactive or daily capped',
            });
            selectedAccount = null;
            continue;
          }
        }

        if (!selectedAccount) {
          // No mailbox currently ready (cooldown or caps). Revert lead to pending and wait for next tick.
          await admin
            .from('campaign_leads')
            .update({ status: 'pending', dispatch_lock_until: null, updated_at: nowIso })
            .eq('id', claimedLead.id);

          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'deferred_inbox_cooldown',
            reason: 'All assigned inboxes are either daily-capped or in jitter cooldown',
          });
          break;
        }

        // Resolve workspace physical_address for {{physical_address}} & optional CAN-SPAM footer
        if (!workspaceAddressCache.has(campaign.workspace_id)) {
          workspaceAddressCache.set(
            campaign.workspace_id,
            Promise.resolve(
              admin.from('workspaces').select('physical_address').eq('id', campaign.workspace_id).maybeSingle()
            ).then(({ data: wsRow }: any) => String(wsRow?.physical_address || '').trim())
          );
        }
        const workspacePhysicalAddress = await workspaceAddressCache.get(campaign.workspace_id)!;
        const senderWithAddress = { ...selectedAccount, physical_address: workspacePhysicalAddress };

        // Compute per-recipient signed unsubscribe URL BEFORE rendering template safely
        const baseUrl = getAppUrl();
        const unsubUrl = buildUnsubscribeUrl(baseUrl, {
          workspaceId: campaign.workspace_id,
          email: leadEmail,
          campaignId: campaign.id,
          leadId: claimedLead.lead_id || claimedLead.id,
        });

        // Render template variant safely (preserves author {{unsubscribe_url}}, normalizes bare-domain var URLs, neutralizes untrusted hrefs)
        const variant = pickVariant(currentStep.variants);
        let { subject, body } = renderSafeEmailTemplate({
          subjectTemplate: variant.subject,
          bodyTemplate: variant.body,
          lead: leadData,
          sender: senderWithAddress,
          unsubscribeUrl: unsubUrl,
        });

        // Check workspace monthly send quota
        const sendQuota = await checkCanSendEmails(campaign.workspace_id, 1);
        if (!sendQuota.allowed) {
          await admin
            .from('campaign_leads')
            .update({ status: 'pending', dispatch_lock_until: null, updated_at: nowIso })
            .eq('id', claimedLead.id);

          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'deferred_quota_exceeded',
            reason: `Workspace monthly send quota reached (${sendQuota.used}/${sendQuota.limit})`,
          });
          break;
        }

        // Resolve Tracking Base URL (verified custom tracking domain or fallback to app URL)
        let trackingBaseUrl = getAppUrl();
        if (selectedAccount.custom_tracking_domain_id) {
          try {
            const ctdKey = `${campaign.workspace_id}:${selectedAccount.custom_tracking_domain_id}`;
            if (!trackingDomainCache.has(ctdKey)) {
              trackingDomainCache.set(
                ctdKey,
                Promise.resolve(
                  admin
                    .from('custom_tracking_domains')
                    .select('domain, status')
                    .eq('id', selectedAccount.custom_tracking_domain_id)
                    .eq('workspace_id', campaign.workspace_id)
                    .maybeSingle()
                ).then(({ data: ctd }: any) => (ctd && ctd.status === 'verified' ? `https://${ctd.domain}` : null))
              );
            }
            const verifiedBase = await trackingDomainCache.get(ctdKey)!;
            if (verifiedBase) trackingBaseUrl = verifiedBase;
          } catch (ctdErr) {
            trackingDomainCache.delete(`${campaign.workspace_id}:${selectedAccount.custom_tracking_domain_id}`);
            console.warn('[tracking] error resolving custom tracking domain:', ctdErr);
          }
        }

        const trackingFlags = resolveTouchTrackingFlags({
          stepOrder: currentStepOrder,
          stepTextOnly: currentStep.text_only,
          campaignTextOnlyFirstTouch: campaign.text_only_first_touch,
          campaignTrackOpens: campaign.track_opens,
          campaignTrackClicks: campaign.track_clicks,
        });

        // Keep the line breaks the author typed; a plain email is cut down to words and links below
        body = keepLineBreaks(body);

        // Open tracking pixel injection (only for HTML emails when track_opens is true)
        if (trackingFlags.applyOpenTracking) {
          try {
            const openToken = crypto.randomBytes(24).toString('base64url');
            const { error: openInsertErr } = await admin.from('tracking_links').insert({
              token: openToken,
              workspace_id: campaign.workspace_id,
              campaign_id: campaign.id,
              campaign_lead_id: claimedLead.id,
              type: 'open',
            });
            // No saved token, no pixel: an unregistered pixel would only 404.
            if (openInsertErr) throw new Error(openInsertErr.message || 'tracking link insert failed');
            const openPixel = `<img src="${trackingBaseUrl}/api/email/t/o/${openToken}" width="1" height="1" alt="" style="display:none;" />`;
            body = `${body}${openPixel}`;
          } catch (openErr) {
            console.warn('[tracking] failed to inject open tracking pixel:', openErr);
          }
        }

        // Click tracking link rewriting (only for HTML emails when track_clicks is true)
        if (trackingFlags.applyClickTracking) {
          body = await rewriteHtmlLinksForTracking(body, {
            baseUrl: trackingBaseUrl,
            workspaceId: campaign.workspace_id,
            campaignId: campaign.id,
            campaignLeadId: claimedLead.id,
            admin,
          });
        }

        // Same-thread follow-up logic for Step 2+
        let inReplyTo: string | undefined = undefined;
        let references: string | undefined = undefined;
        let threadId: string | undefined = claimedLead.thread_id || undefined;

        if (isFirstContact && currentStepOrder > 1 && (!subject || subject.trim() === '')) {
          // A subsequence email that is the lead's first email: no thread to reply in,
          // so use step 1's subject as a fresh subject (no "Re:").
          const step1 = steps.find((s) => s.step_order === 1);
          subject = renderTemplate(step1?.variants?.[0]?.subject || campaign.name, leadData, selectedAccount);
        }

        if (currentStepOrder > 1 && !isFirstContact) {
          if (!subject || subject.trim() === '') {
            if (claimedLead.last_subject && String(claimedLead.last_subject).trim() !== '') {
              const prevSub = String(claimedLead.last_subject).trim();
              subject = prevSub.toLowerCase().startsWith('re:') ? prevSub : `Re: ${prevSub}`;
            } else {
              const step1 = steps.find((s) => s.step_order === 1);
              const rawS1Sub = step1?.variants?.[0]?.subject || campaign.name;
              const renderedS1 = renderTemplate(rawS1Sub, leadData, selectedAccount);
              subject = renderedS1.toLowerCase().startsWith('re:') ? renderedS1 : `Re: ${renderedS1}`;
            }
          }

          inReplyTo = claimedLead.last_message_id || claimedLead.root_message_id || undefined;
          if (
            claimedLead.root_message_id &&
            claimedLead.last_message_id &&
            claimedLead.root_message_id !== claimedLead.last_message_id
          ) {
            references = `${claimedLead.root_message_id} ${claimedLead.last_message_id}`;
          } else {
            references = claimedLead.root_message_id || claimedLead.last_message_id || undefined;
          }
        }

        // RFC 8058 One-Click Unsubscribe Headers + Missing-Body-Link Fallback Footer
        let listUnsubscribe: string | null = null;
        let listUnsubscribePost: string | null = null;

        if (campaign.insert_unsubscribe_header !== false) {
          const monitoredReply = selectedAccount.reply_to_email || selectedAccount.email;
          const hdrs = formatListUnsubscribeHeader(unsubUrl, monitoredReply);
          listUnsubscribe = hdrs.listUnsubscribe;
          listUnsubscribePost = hdrs.listUnsubscribePost;
        }

        body = applyUnsubscribeBodyAndFooter({
          body,
          isHtml: true,
          unsubscribeUrl: unsubUrl,
          shouldAppendFallbackFooter:
            campaign.insert_unsubscribe_header !== false &&
            campaign.append_unsubscribe_footer !== false,
          physicalAddress: workspacePhysicalAddress,
          includePhysicalAddress: Boolean(campaign.include_physical_address),
        });
        const outgoing = finishOutgoingBody(body, trackingFlags.isPlaintext);
        body = outgoing.body;

        // FINAL PRE-SEND SUPPRESSION GATE (right before SMTP / Gmail transport)
        const [finalSuppression, freshLeadRow, freshCampaignRow] = await Promise.all([
          isEmailSuppressed(admin, campaign.workspace_id, leadEmail, { strict: true }),
          admin
            .from('campaign_leads')
            .select('status')
            .eq('id', claimedLead.id)
            .maybeSingle(),
          admin.from('campaigns').select('status').eq('id', campaign.id).maybeSingle(),
        ]);
        if (freshLeadRow?.error || freshCampaignRow?.error) {
          throw new Error(
            `Could not re-check the lead before sending: ${(freshLeadRow?.error || freshCampaignRow?.error)?.message}`
          );
        }

        if (finalSuppression || freshLeadRow?.data?.status === 'unsubscribed') {
          await admin
            .from('campaign_leads')
            .update({
              status: 'unsubscribed',
              crm_status: 'unsubscribe',
              unsubscribed_at: finalSuppression?.unsubscribed_at || nowIso,
              next_send_at: null,
              dispatch_lock_until: null,
              last_error: 'suppressed: unsubscribed',
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);

          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'skipped_suppressed',
            reason: 'suppressed: unsubscribed',
          });
          continue;
        }

        // The lead replied, bounced or was removed from the campaign since it was picked up:
        // leave it as it now is and don't send. ('pending' = its lock ran out; still ours to send.)
        const freshLeadStatus = freshLeadRow?.data?.status;
        if (!['queued', 'pending'].includes(String(freshLeadStatus || ''))) {
          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'skipped_lead_changed',
            reason: `Lead is now ${freshLeadStatus || 'removed'}`,
          });
          continue;
        }

        // The campaign was paused (or deleted) after this run started: put the lead back and stop.
        if (freshCampaignRow?.data?.status !== 'active') {
          await admin
            .from('campaign_leads')
            .update({ status: 'pending', dispatch_lock_until: null, updated_at: nowIso })
            .eq('id', claimedLead.id)
            .eq('status', 'queued');
          result.skipped++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'stopped_campaign_not_active',
            reason: `Campaign is now ${freshCampaignRow?.data?.status || 'deleted'}`,
          });
          break;
        }

        // Duplicate-send guard: if an earlier run already sent this step (the email went out
        // and was logged) but failed to move the lead on, do not send it a second time.
        const priorSend = await findPriorDispatchSend(admin, claimedLead, inReplyTo || null);

        // Build account adapter and dispatch email
        const internalAccount = buildInternalAccountRecord(selectedAccount);
        const sendAttemptStartedAt = Date.now();
        const scheduledAtIso: string | null = claimedLead.next_send_at || null;

        try {
          let messageId: string | null = null;
          let returnedThreadId: string | null = null;

          if (priorSend) {
            messageId = priorSend.message_id || null;
            returnedThreadId = claimedLead.thread_id || threadId || null;
          } else if (options?.dryRunTransport) {
            if (internalAccount.auth_type === 'oauth' && options?.oauthClientOverride) {
              const freshTokens = await ensureFreshGoogleAccessToken(selectedAccount, {
                oauthClientOverride: options.oauthClientOverride,
              });
              internalAccount.access_token = freshTokens.accessToken;
              internalAccount.refresh_token = freshTokens.refreshToken;
              internalAccount.token_expiry = freshTokens.expiryDate;
            }
            const dryRes = await options.dryRunTransport({
              account: selectedAccount,
              internalAccount,
              campaign,
              step: currentStep,
              lead: leadData,
              claimedLead,
              to: leadEmail,
              subject,
              body,
              isHtml: outgoing.isHtml,
              threadId: threadId || null,
              inReplyTo: inReplyTo || null,
              references: references || null,
              listUnsubscribe,
              listUnsubscribePost,
            });
            messageId = dryRes?.messageId || `<dryrun-${crypto.randomUUID()}@scalepods.local>`;
            returnedThreadId = dryRes?.threadId || threadId || `drythread-${crypto.randomUUID()}`;
          } else if (internalAccount.auth_type === 'oauth') {
            // Silently refresh Google access token if expired or expiring within 5 minutes
            const freshTokens = await ensureFreshGoogleAccessToken(selectedAccount, {
              oauthClientOverride: options?.oauthClientOverride,
            });
            internalAccount.access_token = freshTokens.accessToken;
            internalAccount.refresh_token = freshTokens.refreshToken;
            internalAccount.token_expiry = freshTokens.expiryDate;

            try {
              const gmailRes = await sendEmailViaGmail({
                account: internalAccount,
                to: leadEmail,
                subject,
                body,
                isHtml: outgoing.isHtml,
                threadId: threadId || null,
                inReplyTo: inReplyTo || null,
                references: references || null,
                listUnsubscribe,
                listUnsubscribePost,
                replyTo: selectedAccount.reply_to_email || null,
              });
              messageId = gmailRes.messageId || null;
              returnedThreadId = gmailRes.threadId || threadId || null;
            } catch (firstGmailErr: any) {
              if (classifyTransportError(firstGmailErr) === 'oauth_unauthorized_401') {
                const retryTokens = await ensureFreshGoogleAccessToken(selectedAccount, {
                  forceRefresh: true,
                  oauthClientOverride: options?.oauthClientOverride,
                });
                internalAccount.access_token = retryTokens.accessToken;
                internalAccount.refresh_token = retryTokens.refreshToken;
                internalAccount.token_expiry = retryTokens.expiryDate;
                const retryRes = await sendEmailViaGmail({
                  account: internalAccount,
                  to: leadEmail,
                  subject,
                  body,
                  isHtml: outgoing.isHtml,
                  threadId: threadId || null,
                  inReplyTo: inReplyTo || null,
                  references: references || null,
                  listUnsubscribe,
                  listUnsubscribePost,
                  replyTo: selectedAccount.reply_to_email || null,
                });
                messageId = retryRes.messageId || null;
                returnedThreadId = retryRes.threadId || threadId || null;
              } else {
                throw firstGmailErr;
              }
            }
          } else if (internalAccount.auth_type === 'microsoft_oauth') {
            const msRes = await sendEmailViaMicrosoft(selectedAccount, internalAccount, {
              to: leadEmail,
              subject,
              body,
              isHtml: outgoing.isHtml,
              inReplyTo: inReplyTo || null,
              references: references || null,
              listUnsubscribe,
              listUnsubscribePost,
              replyTo: selectedAccount.reply_to_email || null,
            });
            messageId = msRes.messageId || null;
            returnedThreadId = msRes.threadId || threadId || null;
          } else {
            const smtpRes = await sendEmailViaSmtp({
              account: internalAccount,
              to: leadEmail,
              subject,
              body,
              isHtml: outgoing.isHtml,
              inReplyTo,
              references,
              listUnsubscribe,
              listUnsubscribePost,
              replyTo: selectedAccount.reply_to_email || null,
            });
            messageId = smtpRes.messageId || null;
            returnedThreadId = smtpRes.threadId || threadId || null;
          }

          // From here the email has gone out (or had already gone out). Nothing below may
          // throw into the send-failure handler, because that would schedule a resend.
          const sendTimestamp = priorSend?.received_at || nowIso;
          const threadKey = claimedLead.root_message_id || messageId || returnedThreadId;

          if (!priorSend) {
            // Increment account counter atomically (two sends at once must count as two),
            // reset consecutive_hard_bounces, and update timestamps
            try {
              const sentToday = await recordAccountSend(admin, selectedAccount.id, selectedAccount.emails_sent_today || 0, sendTimestamp);
              // the database count also includes sends made by other runs at the same moment
              selectedAccount.emails_sent_today = sentToday;
            } catch (countErr) {
              console.error('Failed to record mailbox send count after a successful send:', countErr);
              selectedAccount.emails_sent_today = (selectedAccount.emails_sent_today || 0) + 1;
            }

            // Log the outbound message first: it is the record that this step went out,
            // which the duplicate-send guard reads if the lead update below fails.
            try {
              const outboundRow: Record<string, unknown> = {
                workspace_id: campaign.workspace_id,
                email_account_id: selectedAccount.id,
                campaign_id: campaign.id,
                campaign_lead_id: claimedLead.id,
                lead_id: claimedLead.lead_id,
                thread_key: threadKey,
                direction: 'outbound',
                from_email: selectedAccount.email,
                to_email: leadEmail,
                subject,
                ...storedCopy(body, outgoing.isHtml),
                message_id: messageId,
                in_reply_to: inReplyTo || null,
                is_read: true,
                received_at: sendTimestamp,
              };
              // Which step and A/B variant this email was (#13b, migration 059).
              const withVariant = {
                ...outboundRow,
                step_order: isSubsequenceDispatch ? null : currentStepOrder,
                // A subsequence email carries the subsequence's id, so it is never sent twice
                // (see subsequenceAlreadySent). Step statistics skip rows without a step_order.
                variant_id: variant?.id ? String(variant.id) : null,
              };
              const first = await admin.from('messages').upsert(withVariant, { onConflict: 'email_account_id,message_id' });
              if (first?.error && isMissingColumnError(first.error, ['step_order', 'variant_id'])) {
                // Before migration 059 the columns don't exist: log the email without them.
                const retry = await admin.from('messages').upsert(outboundRow, { onConflict: 'email_account_id,message_id' });
                if (retry?.error) console.error('Failed to log outbound message in messages table:', retry.error.message);
              } else if (first?.error) {
                console.error('Failed to log outbound message in messages table:', first.error.message);
              }
            } catch (msgErr) {
              console.error('Failed to log outbound message in messages table:', msgErr);
            }
          }

          selectedAccount.consecutive_hard_bounces = 0;
          selectedAccount.last_sent_at = sendTimestamp;
          selectedAccount.last_dispatched_at = sendTimestamp;

          // Check for next sequence step (subsequence dispatches finish after sending)
          const nextStep = isSubsequenceDispatch
            ? null
            : resolveNextStep(steps as any[], currentStepOrder);

          if (nextStep) {
            // Compute next send time via Slice 2 scheduling engine
            const scheduleConfig: CampaignScheduleConfig = {
              timezone: leadSchedule.timezone,
              send_days: leadSchedule.send_days,
              send_window_start: leadSchedule.send_window_start,
              send_window_end: leadSchedule.send_window_end,
            };

            const stepConfig: StepScheduleConfig = {
              step_order: nextStep.step_order,
              schedule_mode: nextStep.schedule_mode,
              delay_days: nextStep.delay_days || 0,
              delay_hours: nextStep.delay_hours || 0,
              delay_minutes: nextStep.delay_minutes || 0,
              allowed_days: nextStep.allowed_days,
              window_start: nextStep.window_start,
              window_end: nextStep.window_end,
              exact_send_at: nextStep.exact_send_at,
              respect_global_window: nextStep.respect_global_window !== false,
            };

            const nextSendAtDate = computeNextSendAt({
              step: stepConfig,
              campaign: scheduleConfig,
              referenceTime: now,
            });

            await updateCampaignLeadAfterSend(admin, claimedLead.id, {
              status: 'pending',
              dispatch_lock_until: null,
              current_step_order: nextStep.step_order,
              next_send_at: nextSendAtDate.toISOString(),
              assigned_account_id: selectedAccount.id,
              root_message_id: claimedLead.root_message_id || messageId,
              last_message_id: messageId,
              thread_id: returnedThreadId,
              last_subject: subject,
              sent_at: sendTimestamp,
              subsequence_id: null,
              last_error: null,
              retry_count: 0,
              last_dispatch_error: null,
              updated_at: sendTimestamp,
            });
          } else {
            // Sequence completed
            await updateCampaignLeadAfterSend(admin, claimedLead.id, {
              status: 'sent',
              dispatch_lock_until: null,
              next_send_at: null,
              assigned_account_id: selectedAccount.id,
              root_message_id: claimedLead.root_message_id || messageId,
              last_message_id: messageId,
              thread_id: returnedThreadId,
              last_subject: subject,
              sent_at: sendTimestamp,
              subsequence_id: null,
              last_error: null,
              retry_count: 0,
              last_dispatch_error: null,
              updated_at: sendTimestamp,
            });
          }

          if (priorSend) {
            result.skipped++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'skipped_already_sent',
              reason: 'this step was already sent; moved the lead on without sending again',
            });
            continue;
          }

          result.sent++;
          campaignSentToday++;
          if (!claimedLead.sent_at) newLeadsToday++;
          try {
            await incrementMonthlySends(campaign.workspace_id, 1);
            await recordSendAttempt({
              workspaceId: campaign.workspace_id,
              campaignId: campaign.id,
              inboxId: selectedAccount.id,
              messageId,
              status: 'sent',
              providerCode: '250 OK',
              latencyMs: Date.now() - sendAttemptStartedAt,
              scheduledAt: scheduledAtIso,
              sentAt: sendTimestamp,
              correlationId,
            });
            await recordJobEvent({
              workspaceId: campaign.workspace_id,
              queue: 'dispatch_worker',
              jobId: claimedLead.id,
              state: 'sent',
              workerId: 'dispatch_worker',
              correlationId,
            });
          } catch (bookkeepingErr) {
            // The email went out; a usage or log write failing must not mark it as failed.
            console.error('[dispatch] bookkeeping after send failed:', bookkeepingErr);
          }
          logger.info({
            service: 'dispatch',
            action: 'email_sent',
            workspace_id: campaign.workspace_id,
            campaign_id: campaign.id,
            step_order: currentStepOrder,
            account_id: selectedAccount.id,
          });
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'sent',
            messageId,
          });
        } catch (sendErr: any) {
          const sendLatencyMs = Date.now() - sendAttemptStartedAt;
          const cleanErrMsg = sanitizeTransportError(sendErr);
          const providerCode = extractProviderCode(sendErr);
          const category = classifyTransportError(sendErr);
          console.error(`Failed to send email to ${leadEmail} [${category}]:`, cleanErrMsg);

          if (category === 'auth_permanent' || category === 'oauth_unauthorized_401') {
            const reason =
              sendErr instanceof GoogleReconnectRequiredError
                ? sanitizeTransportError(sendErr.message)
                : cleanErrMsg || 'Mailbox authentication failed or revoked. Please reconnect mailbox.';
            await recordSendAttempt({
              workspaceId: campaign.workspace_id,
              campaignId: campaign.id,
              inboxId: selectedAccount.id,
              status: 'auth_failed',
              providerCode: providerCode || '401/535',
              errorMessage: reason,
              latencyMs: sendLatencyMs,
              scheduledAt: scheduledAtIso,
              correlationId,
            });
            await recordJobEvent({
              workspaceId: campaign.workspace_id,
              queue: 'dispatch_worker',
              jobId: claimedLead.id,
              state: 'deferred_auth_failed',
              workerId: 'dispatch_worker',
              errorMessage: reason,
              correlationId,
            });
            await markAccountNeedsReconnect(selectedAccount.id, reason, campaign.workspace_id);
            selectedAccount.is_active = false;
            selectedAccount.connection_status = 'needs_reconnect';
            selectedAccount.status = 'needs_reconnect';
            selectedAccount.pause_reason = reason;

            // Zero Lead Loss: release lock, keep lead pending, clear assigned_account_id on Step 1 so healthy inbox fails over
            await admin
              .from('campaign_leads')
              .update({
                status: 'pending',
                dispatch_lock_until: null,
                assigned_account_id: isFirstContact ? null : claimedLead.assigned_account_id,
                last_error: `Paused sender (${selectedAccount.email}): reconnect required`,
                last_dispatch_error: reason,
                updated_at: nowIso,
              })
              .eq('id', claimedLead.id);

            result.skipped++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'deferred_sender_needs_reconnect',
              reason,
            });
            continue;
          }

          if (category === 'transient') {
            // Immediate per-tick inbox backoff on 429 / throttling so next leads fail over to healthy inboxes
            const errText = `${sendErr?.status || ''} ${sendErr?.responseCode || ''} ${cleanErrMsg}`;
            if (/\b429\b|rate.?limit|too many requests|quota exceeded/i.test(errText)) {
              selectedAccount.emails_sent_today = 999999;
              logger.warn({
                service: 'dispatch',
                action: 'inbox_429_throttled_for_tick',
                correlation_id: options?.correlationId || null,
                workspace_id: campaign.workspace_id,
                campaign_id: campaign.id,
                account_id: selectedAccount.id,
              });
            }

            const nextRetryCount = (claimedLead.retry_count || 0) + 1;
            const schedCfg: CampaignScheduleConfig = {
              timezone: leadSchedule.timezone,
              send_days: leadSchedule.send_days,
              send_window_start: leadSchedule.send_window_start,
              send_window_end: leadSchedule.send_window_end,
            };
            const backoff = computeWindowSafeBackoff({
              nextRetryCount,
              now,
              campaign: schedCfg,
            });

            if (!backoff.exhausted && backoff.nextSendAt) {
              const retryIso = backoff.nextSendAt.toISOString();
              logger.warn({
                service: 'dispatch',
                action: 'transient_requeue',
                workspace_id: campaign.workspace_id,
                campaign_id: campaign.id,
                retry_count: nextRetryCount,
                error_code: String(sendErr?.code || sendErr?.status || 'TRANSIENT'),
              });
              await admin
                .from('campaign_leads')
                .update({
                  status: 'pending',
                  dispatch_lock_until: null,
                  retry_count: nextRetryCount,
                  next_send_at: retryIso,
                  last_dispatch_error: cleanErrMsg,
                  last_error: `Transient error (attempt ${nextRetryCount}/4, retry in ${backoff.delayMinutes}m): ${cleanErrMsg}`,
                  updated_at: nowIso,
                })
                .eq('id', claimedLead.id);

              await recordSendAttempt({
                workspaceId: campaign.workspace_id,
                campaignId: campaign.id,
                inboxId: selectedAccount.id,
                status: 'transient_deferred',
                providerCode: providerCode || String(sendErr?.code || sendErr?.status || 'TRANSIENT'),
                errorMessage: cleanErrMsg,
                latencyMs: sendLatencyMs,
                scheduledAt: scheduledAtIso,
                correlationId,
              });
              await recordJobEvent({
                workspaceId: campaign.workspace_id,
                queue: 'dispatch_worker',
                jobId: claimedLead.id,
                state: 'requeued',
                workerId: 'dispatch_worker',
                errorMessage: cleanErrMsg,
                correlationId,
              });

              result.skipped++;
              result.details.push({
                campaignId: campaign.id,
                campaignName: campaign.name,
                leadEmail,
                action: 'transient_retry_scheduled',
                reason: cleanErrMsg,
              });
              continue;
            }

            // Max 4 transient attempts exhausted -> mark failed cleanly
            await admin
              .from('campaign_leads')
              .update({
                status: 'failed',
                dispatch_lock_until: null,
                next_send_at: null,
                retry_count: nextRetryCount,
                last_dispatch_error: cleanErrMsg,
                last_error: `Max retries exhausted (${nextRetryCount}/4): ${cleanErrMsg}`,
                updated_at: nowIso,
              })
              .eq('id', claimedLead.id);

            await recordSendAttempt({
              workspaceId: campaign.workspace_id,
              campaignId: campaign.id,
              inboxId: selectedAccount.id,
              status: 'failed',
              providerCode: providerCode || String(sendErr?.code || sendErr?.status || 'MAX_RETRIES'),
              errorMessage: cleanErrMsg,
              latencyMs: sendLatencyMs,
              scheduledAt: scheduledAtIso,
              correlationId,
            });
            await recordJobEvent({
              workspaceId: campaign.workspace_id,
              queue: 'dispatch_worker',
              jobId: claimedLead.id,
              state: 'failed',
              workerId: 'dispatch_worker',
              errorMessage: `Max retries exhausted: ${cleanErrMsg}`,
              correlationId,
            });

            result.failed++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'failed',
              reason: `Max retries exhausted: ${cleanErrMsg}`,
            });
            continue;
          }

          if (category === 'hard_bounce_5xx') {
            await recordSendAttempt({
              workspaceId: campaign.workspace_id,
              campaignId: campaign.id,
              inboxId: selectedAccount.id,
              status: 'bounced',
              providerCode: providerCode || '550 5.1.1',
              errorMessage: cleanErrMsg,
              latencyMs: sendLatencyMs,
              scheduledAt: scheduledAtIso,
              correlationId,
            });
            await recordJobEvent({
              workspaceId: campaign.workspace_id,
              queue: 'dispatch_worker',
              jobId: claimedLead.id,
              state: 'bounced',
              workerId: 'dispatch_worker',
              errorMessage: cleanErrMsg,
              correlationId,
            });
            const hbRes = await recordHardBounceAndEnforceKillSwitch({
              workspaceId: campaign.workspace_id,
              campaignId: campaign.id,
              campaignLeadId: claimedLead.id,
              leadId: claimedLead.lead_id,
              leadEmail,
              emailAccountId: selectedAccount.id,
              senderEmail: selectedAccount.email,
              stepOrder: currentStepOrder,
              smtpCode: providerCode,
              reason: cleanErrMsg,
              nowIso,
            });
            if (hbRes.inboxPaused) {
              selectedAccount.is_active = false;
              selectedAccount.status = 'paused';
              selectedAccount.connection_status = 'paused';
            }
            result.failed++;
            result.details.push({
              campaignId: campaign.id,
              campaignName: campaign.name,
              leadEmail,
              action: 'hard_bounce_5xx',
              reason: cleanErrMsg,
            });
            continue;
          }

          await admin
            .from('campaign_leads')
            .update({
              status: 'failed',
              dispatch_lock_until: null,
              last_dispatch_error: cleanErrMsg,
              last_error: cleanErrMsg || 'Email delivery transport failed',
              updated_at: nowIso,
            })
            .eq('id', claimedLead.id);

          await recordSendAttempt({
            workspaceId: campaign.workspace_id,
            campaignId: campaign.id,
            inboxId: selectedAccount.id,
            status: 'failed',
            providerCode: providerCode || '550',
            errorMessage: cleanErrMsg || 'Email delivery transport failed',
            latencyMs: sendLatencyMs,
            scheduledAt: scheduledAtIso,
            correlationId,
          });
          await recordJobEvent({
            workspaceId: campaign.workspace_id,
            queue: 'dispatch_worker',
            jobId: claimedLead.id,
            state: 'failed',
            workerId: 'dispatch_worker',
            errorMessage: cleanErrMsg || 'Email delivery transport failed',
            correlationId,
          });

          result.failed++;
          result.details.push({
            campaignId: campaign.id,
            campaignName: campaign.name,
            leadEmail,
            action: 'failed',
            reason: cleanErrMsg || 'Email delivery transport failed',
          });
        }
      }
      } catch (campErr: any) {
        logger.error({
          service: 'dispatch',
          action: 'campaign_isolated_failure',
          correlation_id: options?.correlationId || null,
          workspace_id: campaign.workspace_id,
          campaign_id: campaign.id,
          message: sanitizeTransportError(campErr),
        });
        result.failed++;
        result.details.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          action: 'campaign_error_isolated',
          reason: sanitizeTransportError(campErr),
        });
      }
    }

    return result;
  } catch (err: any) {
    dispatchError = err?.message || 'Dispatch cycle execution failed';
    throw err;
  } finally {
    await recordWorkerFinish('dispatch_worker', result.sent, dispatchError);
    (globalThis as any)[GLOBAL_DISPATCH_LOCK_KEY] = false;
  }
}

/**
 * Claims the next due follow-up (a lead that already got an email), for campaigns that reached
 * their "new leads per day" cap. Same rules as claim_next_campaign_lead, minus new leads.
 */
export async function claimNextFollowUp(
  admin: DispatchDb,
  campaignId: string,
  nowTs: number,
  nowIso: string
): Promise<{ lead: any; error: any }> {
  // Give back follow-ups an earlier run claimed and never finished.
  await admin
    .from('campaign_leads')
    .update({ status: 'pending', dispatch_lock_until: null })
    .eq('campaign_id', campaignId)
    .eq('status', 'queued')
    .lt('dispatch_lock_until', nowIso);
  const { data: candidates, error } = await admin
    .from('campaign_leads')
    .select('*')
    .eq('campaign_id', campaignId)
    .eq('status', 'pending')
    .not('sent_at', 'is', null)
    .or(`next_send_at.is.null,next_send_at.lte.${nowIso}`)
    .order('next_send_at', { ascending: true, nullsFirst: true })
    .limit(1);
  const row = candidates?.[0];
  if (error || !row) return { lead: null, error };
  const { data: locked, error: lockErr } = await admin
    .from('campaign_leads')
    .update({ status: 'queued', dispatch_lock_until: new Date(nowTs + 5 * 60_000).toISOString(), updated_at: nowIso })
    .eq('id', row.id)
    .eq('status', 'pending')
    .select('*');
  return { lead: locked?.[0] || null, error: lockErr };
}

/**
 * Adds one to an inbox's sent-today counter in a single UPDATE (migration 057) and returns the new count.
 * Falls back to the old read-modify-write only when the function is not installed yet.
 */
export async function recordAccountSend(
  admin: { rpc: (fn: string, args: Record<string, unknown>) => any; from: (t: string) => any },
  accountId: string,
  knownCount: number,
  sentAtIso: string
): Promise<number> {
  let data: unknown = null;
  let error: { code?: string; message?: string } | null = null;
  try {
    const res = await admin.rpc('increment_email_account_sent', {
      p_account_id: accountId,
      p_sent_at: sentAtIso,
    });
    data = res?.data ?? null;
    error = res?.error ?? null;
  } catch (err: any) {
    error = { message: err?.message || 'increment_email_account_sent call failed' };
  }
  if (!error) {
    const n = Array.isArray(data) ? data[0] : data;
    return typeof n === 'number' ? n : knownCount + 1;
  }
  const missing =
    error.code === 'PGRST202' || error.code === '42883' || /increment_email_account_sent/i.test(error.message || '');
  if (!missing) {
    console.error('[dispatch] increment_email_account_sent failed:', error.message);
  }
  await admin
    .from('email_accounts')
    .update({
      emails_sent_today: knownCount + 1,
      consecutive_hard_bounces: 0,
      pause_reason: null,
      last_error: null,
      last_sent_at: sentAtIso,
      last_dispatched_at: sentAtIso,
      updated_at: sentAtIso,
    })
    .eq('id', accountId);
  return knownCount + 1;
}

type DispatchDb = { from: (t: string) => any };

/**
 * Finds an outbound email that an earlier dispatch run already sent for this lead's
 * current step but never recorded on the lead (the lead update failed after the send).
 * A dispatch email for this step was logged after the lead's last recorded send, by no
 * teammate, and replies to the same message this step would reply to.
 * Returns null when nothing was found or the lookup itself failed (send as normal).
 */
export async function findPriorDispatchSend(
  admin: DispatchDb,
  claimedLead: { id: string; sent_at?: string | null; created_at?: string | null },
  expectedInReplyTo: string | null
): Promise<{ message_id: string | null; received_at: string } | null> {
  const since = claimedLead.sent_at || claimedLead.created_at || null;
  try {
    let q = admin
      .from('messages')
      .select('message_id, received_at, in_reply_to, sent_by_user_id')
      .eq('campaign_lead_id', claimedLead.id)
      .eq('direction', 'outbound')
      .is('sent_by_user_id', null);
    if (since) q = q.gt('received_at', since);
    const { data, error } = await q.order('received_at', { ascending: false }).limit(5);
    if (error || !Array.isArray(data)) return null;
    const hit = data.find((m: any) => (m?.in_reply_to || null) === (expectedInReplyTo || null) && m?.received_at);
    return hit ? { message_id: hit.message_id || null, received_at: hit.received_at } : null;
  } catch {
    return null;
  }
}

/** Statuses that say the lead's sequence is over; a finished send must not reopen it. */
const LEAD_STOPPED_STATUSES = ['replied', 'auto_replied', 'unsubscribed', 'bounced'];

/**
 * Moves a lead on after its email went out. Checks the result and retries, because a
 * silent failure here leaves the lead due again and it would get the same email twice.
 * If the lead replied, unsubscribed or bounced while the email was going out, that status
 * stays and only the record of the send is saved, so no further follow-up goes out.
 */
export async function updateCampaignLeadAfterSend(
  admin: DispatchDb,
  campaignLeadId: string,
  patch: Record<string, unknown>,
  attempts = 3
): Promise<boolean> {
  for (let i = 1; i <= attempts; i++) {
    try {
      const { data: current } = await admin
        .from('campaign_leads')
        .select('status')
        .eq('id', campaignLeadId)
        .maybeSingle();
      let toSave = patch;
      if (LEAD_STOPPED_STATUSES.includes(String(current?.status || ''))) {
        const { status: _status, next_send_at: _nextSendAt, ...sendRecord } = patch;
        toSave = { ...sendRecord, next_send_at: null };
      }
      const res = await admin.from('campaign_leads').update(toSave).eq('id', campaignLeadId);
      if (!res?.error) return true;
      console.error(`[dispatch] lead update after send failed (try ${i}/${attempts}):`, res.error?.message);
    } catch (err: any) {
      console.error(`[dispatch] lead update after send threw (try ${i}/${attempts}):`, err?.message || err);
    }
    if (i < attempts) await new Promise((r) => setTimeout(r, 200 * i));
  }
  return false;
}

/** True when PostgREST/Postgres says one of these columns doesn't exist (migration not applied yet). */
export function isMissingColumnError(err: { code?: string; message?: string } | null | undefined, columns: string[]): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  if (err.code !== 'PGRST204' && err.code !== '42703' && !/column/i.test(msg)) return false;
  return columns.some((c) => msg.includes(c));
}
