import dns from 'node:dns';
import { createAdminClient } from './supabase/admin';
import { getAppUrl } from './config';
import { sendViaWorkspaceInbox } from './reply-notifications';
import { emailLlmFetch } from '@/lib/email/ai-budget';
import { fetchAllRows } from './chunked-supabase';
import {
  checkDomainBlocklists,
  blocklistFinding,
  checkSendingDomain,
  DnsResolvers,
  DomainAccountHint,
  SHARED_MAIL_DOMAINS,
  sendingDomainOf,
} from './deliverability-checks';
import {
  buildDeliverabilitySlackMessage,
  decryptSlackWebhook,
  postSlackWebhook,
} from './slack-alerts';

/** How long to wait for the AI before giving up. */
const AI_WAIT_MS = 45_000;

let dnsResolvers: DnsResolvers = {
  resolveTxt: (host) => dns.promises.resolveTxt(host),
  resolve4: (host) => dns.promises.resolve4(host),
};

/** Tests swap DNS for canned answers. */
export function setDeliverabilityDnsResolvers(r: DnsResolvers | null) {
  dnsResolvers = r || {
    resolveTxt: (host) => dns.promises.resolveTxt(host),
    resolve4: (host) => dns.promises.resolve4(host),
  };
}

/** How many sending domains one cycle checks (each is ~20 DNS lookups). */
export const MAX_DOMAINS_PER_CYCLE = 15;
/** Copy warnings per run: one per campaign, for the first few campaigns only. */
export const MAX_COPY_WARNINGS = 10;

export interface DeliverabilityFinding {
  severity: 'healthy' | 'warning' | 'critical';
  category:
    | 'dns'
    | 'blacklist'
    | 'bounce_rate'
    | 'inbox_health'
    | 'esp_balance'
    | 'copy_spam_risk';
  title: string;
  description: string;
  action_type: 'pause_inbox' | 'pause_campaign' | 'none';
  target_id: string | null;
}

/**
 * Bounce thresholds, in line with common cold-email guidance: under 3% is fine,
 * 3-5% needs attention, over 5% risks the domain. Rates are only judged on
 * leads actually emailed in the last 30 days, and a small sample can only
 * raise a warning (2 bounces out of 12 sends is noise, not a crisis).
 */
export const BOUNCE_WARNING_RATE = 0.03;
export const BOUNCE_CRITICAL_RATE = 0.05;
export const MIN_SENDS_FOR_WARNING = 10;
export const MIN_SENDS_FOR_CRITICAL = 30;
export const BOUNCE_WINDOW_DAYS = 30;

export function bounceSeverity(sent: number, bounced: number): 'critical' | 'warning' | null {
  if (sent < MIN_SENDS_FOR_WARNING || bounced <= 0) return null;
  // On a small sample a single bounce is usually one bad address, not a list problem.
  if (sent < MIN_SENDS_FOR_CRITICAL && bounced < 2) return null;
  const rate = bounced / sent;
  if (rate >= BOUNCE_CRITICAL_RATE && sent >= MIN_SENDS_FOR_CRITICAL) return 'critical';
  if (rate >= BOUNCE_WARNING_RATE) return 'warning';
  return null;
}

const SCORE_PENALTIES: Record<DeliverabilityFinding['category'], { critical: number; warning: number; cap: number }> = {
  blacklist: { critical: 35, warning: 10, cap: 50 },
  bounce_rate: { critical: 15, warning: 6, cap: 35 },
  inbox_health: { critical: 12, warning: 5, cap: 25 },
  dns: { critical: 10, warning: 5, cap: 15 },
  copy_spam_risk: { critical: 5, warning: 3, cap: 10 },
  esp_balance: { critical: 3, warning: 3, cap: 3 },
};

/**
 * 100 minus penalties, each category capped, so one root cause (for example
 * a bad list sent from two inboxes and three campaigns) can't push the score to 0 alone.
 */
export function computeDeliverabilityScore(findings: DeliverabilityFinding[]): number {
  const byCategory = new Map<string, number>();
  for (const f of findings) {
    if (f.severity !== 'critical' && f.severity !== 'warning') continue;
    const p = SCORE_PENALTIES[f.category];
    if (!p) continue;
    byCategory.set(f.category, (byCategory.get(f.category) || 0) + p[f.severity]);
  }
  let penalty = 0;
  for (const [cat, sum] of byCategory) penalty += Math.min(sum, SCORE_PENALTIES[cat as DeliverabilityFinding['category']].cap);
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

/** Stable identity for a recommendation, so a changing percentage doesn't create a new card every cycle. */
export function recommendationKey(r: { category: string; title: string; target_id?: string | null; action_type?: string | null }): string {
  if (r.target_id) return `${r.category}::${r.action_type || ''}::${r.target_id}`;
  return `${r.category}::${String(r.title || '').replace(/\(?\d+(?:\.\d+)?%\)?/g, '#').trim()}`;
}

interface ContactedLead {
  campaign_id: string | null;
  assigned_account_id: string | null;
  status: string | null;
  bounced_at?: string | null;
}

export function bounceFindings(
  contacted: ContactedLead[],
  accounts: Array<{ id: string; email: string; is_active?: boolean | null }>,
  campaigns: Array<{ id: string; name: string; status?: string | null }>
): DeliverabilityFinding[] {
  const isBounced = (l: ContactedLead) => l.status === 'bounced' || Boolean(l.bounced_at);
  const tally = (key: 'assigned_account_id' | 'campaign_id') => {
    const m = new Map<string, { sent: number; bounced: number }>();
    for (const l of contacted) {
      const id = l[key];
      if (!id) continue;
      const t = m.get(id) || { sent: 0, bounced: 0 };
      t.sent++;
      if (isBounced(l)) t.bounced++;
      m.set(id, t);
    }
    return m;
  };
  const byAccount = tally('assigned_account_id');
  const byCampaign = tally('campaign_id');
  const out: DeliverabilityFinding[] = [];
  const window = `last ${BOUNCE_WINDOW_DAYS} days`;

  for (const acc of accounts) {
    const t = byAccount.get(acc.id);
    const sev = t ? bounceSeverity(t.sent, t.bounced) : null;
    if (!t || !sev) continue;
    const pct = ((t.bounced / t.sent) * 100).toFixed(1);
    out.push({
      severity: sev,
      category: 'bounce_rate',
      title: `High bounce rate on ${acc.email}`,
      description: `${t.bounced} of ${t.sent} emails sent from ${acc.email} in the ${window} bounced (${pct}%). Under 3% is healthy${
        sev === 'critical' ? '; over 5% can hurt your domain, so pause this inbox and clean the list.' : '. Verify the list before sending more.'
      }`,
      action_type: sev === 'critical' && acc.is_active !== false ? 'pause_inbox' : 'none',
      target_id: acc.id,
    });
  }

  for (const camp of campaigns) {
    if (camp.status !== 'active') continue; // pausing a finished or paused campaign does nothing
    const t = byCampaign.get(camp.id);
    const sev = t ? bounceSeverity(t.sent, t.bounced) : null;
    if (!t || !sev) continue;
    const pct = ((t.bounced / t.sent) * 100).toFixed(1);
    out.push({
      severity: sev,
      category: 'bounce_rate',
      title: `High bounce rate in campaign "${camp.name}"`,
      description: `${t.bounced} of ${t.sent} emails in the ${window} bounced (${pct}%). ${
        sev === 'critical' ? 'Pause it and verify the remaining leads to protect your domain.' : 'Verify the remaining leads before it sends more.'
      }`,
      action_type: sev === 'critical' ? 'pause_campaign' : 'none',
      target_id: camp.id,
    });
  }
  return out;
}

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export async function ensureDefaultDeliverabilityAgent(workspaceId: string) {
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from('workspace_agents')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'deliverability_agent')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existing) return existing;

  const { data: created } = await admin
    .from('workspace_agents')
    .insert({
      workspace_id: workspaceId,
      name: 'Deliverability Agent',
      agent_type: 'deliverability_agent',
      status: 'active',
      mode: 'review',
      campaign_scope: 'all',
      campaign_ids: [],
      skip_ooo: true,
      skip_auto_replies: true,
      skip_not_interested: true,
      max_auto_replies_per_lead: 2,
      reply_delay_minutes: 0,
      escalation_triggers: ['critical'],
    })
    .select('*')
    .single();

  return created;
}

/** Subject and body of every A/B variant of a step, as one text for the copy check. */
export function stepCopyText(step: { variants?: unknown }): string {
  const variants = Array.isArray(step?.variants) ? step.variants : [];
  return variants
    .map((v: any) => `${v?.subject || ''} ${String(v?.body || '').replace(/<[^>]+>/g, ' ')}`)
    .join(' ');
}

const SPAM_PHRASES = [
  '100% free',
  'act now',
  'guaranteed',
  'make money fast',
  'no obligation',
  'click here now',
  'risk-free',
  'winner',
];

export async function runDeliverabilityCycle(workspaceId: string, agentId: string) {
  const admin = createAdminClient();

  const { data: agent } = await admin
    .from('workspace_agents')
    .select('*')
    .eq('id', agentId)
    .eq('workspace_id', workspaceId)
    .single();

  if (!agent) {
    throw new Error('Deliverability agent not found');
  }

  const bounceSince = new Date(Date.now() - BOUNCE_WINDOW_DAYS * 86_400_000).toISOString();
  const [
    { data: accounts },
    { data: trackingDomains },
    { data: campaigns },
    { data: campaignLeads },
    { data: campaignSteps },
  ] = await Promise.all([
    admin.from('email_accounts').select('*').eq('workspace_id', workspaceId),
    admin.from('custom_tracking_domains').select('*').eq('workspace_id', workspaceId),
    admin.from('campaigns').select('*').eq('workspace_id', workspaceId),
    fetchAllRows(
      () =>
        admin
          .from('campaign_leads')
          .select('id, campaign_id, assigned_account_id, status, bounced_at')
          .eq('workspace_id', workspaceId)
          .or(`sent_at.gte.${bounceSince},bounced_at.gte.${bounceSince}`),
      { maxRows: 200_000 }
    ).then((r) => ({ data: r.rows })),
    admin
      .from('campaign_steps')
      .select('id, campaign_id, variants')
      .eq('workspace_id', workspaceId),
  ]);

  const findings: DeliverabilityFinding[] = [];
  let signalsChecked = 0;

  // 1. SPF, DKIM, DMARC and blocklists for each sending domain of active inboxes
  const activeAccounts = (accounts || []).filter((a: any) => a.is_active !== false);
  const byDomain = new Map<string, DomainAccountHint[]>();
  for (const a of activeAccounts) {
    const d = sendingDomainOf(a.email);
    if (!d || SHARED_MAIL_DOMAINS.has(d)) continue;
    const list = byDomain.get(d) || [];
    list.push({ esp_type: a.esp_type, provider: a.provider, dkim_selector: a.dkim_selector });
    byDomain.set(d, list);
  }
  const domains = Array.from(byDomain.keys()).sort().slice(0, MAX_DOMAINS_PER_CYCLE);
  const domainResults: Awaited<ReturnType<typeof checkSendingDomain>>[] = [];
  for (let i = 0; i < domains.length; i += 3) {
    const batch = domains.slice(i, i + 3);
    domainResults.push(
      ...(await Promise.all(batch.map((d) => checkSendingDomain(d, byDomain.get(d) || [], dnsResolvers))))
    );
  }
  const blocklistsUnchecked = new Set<string>();
  for (const r of domainResults) {
    signalsChecked += r.signalsChecked;
    for (const f of r.findings) findings.push({ ...f, action_type: 'none', target_id: null });
    r.blocklistsUnchecked.forEach((l) => blocklistsUnchecked.add(l));
  }

  // Tracking domains: verification status, and whether links through them are blocklisted
  for (const td of trackingDomains || []) {
    signalsChecked += 1;
    if (td.status !== 'verified') {
      findings.push({
        severity: 'warning',
        category: 'dns',
        title: `Unverified Tracking Domain: ${td.domain}`,
        description: `Custom tracking domain ${td.domain} is not verified; open/click tracking falls back or fails SSL.`,
        action_type: 'none',
        target_id: null,
      });
      continue;
    }
    const tdDomain = String(td.domain || '').toLowerCase().trim();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(tdDomain)) continue;
    const bl = await checkDomainBlocklists(tdDomain, dnsResolvers);
    bl.unchecked.forEach((l) => blocklistsUnchecked.add(l));
    if (bl.listedOn.length > 0) {
      findings.push({ ...blocklistFinding(tdDomain, bl.listedOn, 'tracking'), action_type: 'none', target_id: null });
    }
  }

  // 2. Inbox Health checks (an inbox that is already paused can't fail sends)
  const leadsList = (campaignLeads || []) as ContactedLead[];
  for (const acc of accounts || []) {
    signalsChecked += 1;
    const isDegraded =
      acc.connection_status === 'needs_reconnect' ||
      (acc.connection_status && acc.connection_status !== 'connected');

    if (isDegraded) {
      findings.push({
        severity: acc.is_active === false ? 'warning' : 'critical',
        category: 'inbox_health',
        title: `Inbox needs reconnecting: ${acc.email}`,
        description:
          acc.is_active === false
            ? `${acc.email} is paused and disconnected (status "${acc.connection_status || 'error'}"). Reconnect it in Email accounts before turning it back on.`
            : `${acc.email} can't send right now (status "${acc.connection_status || 'error'}"). Reconnect it in Email accounts, or pause it so campaigns use your other inboxes.`,
        action_type: acc.is_active === false ? 'none' : 'pause_inbox',
        target_id: acc.id,
      });
    }
  }

  // Bounce rates per inbox and per active campaign (emails sent in the window only)
  findings.push(...bounceFindings(leadsList, (accounts || []) as any[], (campaigns || []) as any[]));

  // 3. Campaign Copy Spam-Risk Scan
  // The wording lives in each step's A/B variants. Active campaigns first, and at most
  // MAX_COPY_WARNINGS so a workspace full of old drafts doesn't bury the other findings.
  let copyWarnings = 0;
  const campaignsForCopyCheck = [...(campaigns || [])].sort(
    (a: any, b: any) => Number(b.status === 'active') - Number(a.status === 'active')
  );
  for (const camp of campaignsForCopyCheck) {
    signalsChecked += 1;
    if (copyWarnings >= MAX_COPY_WARNINGS) continue;

    if (camp.status === 'active' || camp.status === 'draft') {
      const steps = (campaignSteps || []).filter((s: any) => s.campaign_id === camp.id);
      for (const step of steps) {
        signalsChecked += 1;
        const combined = stepCopyText(step);
        const lower = combined.toLowerCase();
        const hitPhrase = SPAM_PHRASES.find((p) => lower.includes(p));
        const capsWords = (combined.match(/\b[A-Z]{5,}\b/g) || []).length;
        const linkCount = (combined.match(/https?:\/\//gi) || []).length;

        if (hitPhrase || capsWords >= 3 || linkCount > 3) {
          const reasons = [
            hitPhrase ? `spam phrase "${hitPhrase}"` : '',
            capsWords >= 3 ? `${capsWords} ALL-CAPS words` : '',
            linkCount > 3 ? `${linkCount} URLs` : '',
          ]
            .filter(Boolean)
            .join(', ');

          findings.push({
            severity: 'warning',
            category: 'copy_spam_risk',
            title: `Spam-Risk Copy in "${camp.name}"`,
            description: `Detected ${reasons}. Clean copy before scaling volume.`,
            action_type: 'pause_campaign',
            target_id: camp.id,
          });
          copyWarnings += 1;
          break; // 1 warning per campaign is enough
        }
      }
    }
  }

  // 4. ESP Balance check
  if (activeAccounts.length >= 2) {
    signalsChecked += 1;
    const espSet = new Set(activeAccounts.map((a: any) => a.esp_type || a.provider || 'unknown'));
    if (espSet.size === 1) {
      findings.push({
        severity: 'warning',
        category: 'esp_balance',
        title: 'Single-ESP Concentration',
        description: `All ${activeAccounts.length} active inboxes share one provider. Diversify across Google & Microsoft/SMTP for resilience.`,
        action_type: 'none',
        target_id: null,
      });
    }
  }

  const warningsCount = findings.filter((f) => f.severity === 'warning').length;
  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const healthScore = computeDeliverabilityScore(findings);

  // 5. Synthesize executive summary via gpt-6-luna (fallback to deterministic markdown)
  let summaryMarkdown = `### Workspace Deliverability Score: **${healthScore}/100**\n\n- **Signals Checked:** ${signalsChecked}\n- **Critical Risks:** ${criticalCount}\n- **Warnings:** ${warningsCount}\n\n`;
  if (findings.length === 0) {
    summaryMarkdown += 'All checked inboxes, DNS records, and campaign copy look healthy.';
  } else {
    summaryMarkdown += findings
      .map((f) => `- **[${f.severity.toUpperCase()}] ${f.title}:** ${f.description}`)
      .join('\n');
  }
  const uncheckedNote =
    blocklistsUnchecked.size > 0
      ? `\n\n_Couldn't check ${Array.from(blocklistsUnchecked).join(', ')} this time: the list didn't answer our DNS server._`
      : '';

  let tokensUsed = 0;
  let modelUsed = 'deterministic-v1';
  const apiKey = process.env.OPENAI_API_KEY;

  if (apiKey) {
    const candidates = ['gpt-6-luna', 'gpt-4o-mini'] as const;
    const prompt = `Summarize these live email deliverability signals in crisp Markdown (max 160 words) with two short sections: **Key Risks** and **Recommended Next Steps**.
Health Score: ${healthScore}/100 | Signals Checked: ${signalsChecked} | Critical: ${criticalCount} | Warnings: ${warningsCount}
Findings JSON:
${JSON.stringify(findings.slice(0, 12))}`;

    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      const isGpt6 = m.startsWith('gpt-6');
      const payload: Record<string, any> = {
        model: m,
        messages: [{ role: 'user', content: prompt }],
      };
      if (isGpt6) {
        payload.reasoning_effort = 'none';
        payload.max_completion_tokens = 700;
      } else {
        payload.temperature = 0.2;
        payload.max_tokens = 700;
      }

      try {
        const res = await emailLlmFetch({ feature: 'email.deliverability', workspaceId })('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(AI_WAIT_MS),
        });
        if (res.ok) {
          const json = await res.json();
          const text = String(json.choices?.[0]?.message?.content || '').trim();
          if (text) {
            summaryMarkdown = text;
            modelUsed = m;
            tokensUsed = Number(json.usage?.total_tokens || 0);
          }
          break;
        }
        const errText = await res.text();
        const isMissing = res.status === 404 || /model_not_found|does not exist|not found/i.test(errText);
        if (!isMissing || i === candidates.length - 1) break;
      } catch {
        break;
      }
    }
  }

  summaryMarkdown += uncheckedNote;

  // Persist cycle & recommendations
  const { data: cycle, error: cycErr } = await admin
    .from('deliverability_cycles')
    .insert({
      workspace_id: workspaceId,
      agent_id: agentId,
      health_score: healthScore,
      signals_checked: signalsChecked,
      warnings_count: warningsCount,
      critical_count: criticalCount,
      summary_markdown: summaryMarkdown,
      tokens_used: tokensUsed,
      model_used: modelUsed,
    })
    .select('*')
    .single();

  if (cycErr || !cycle) {
    throw new Error(`Failed saving deliverability cycle: ${cycErr?.message}`);
  }

  // Deduplicate against existing OPEN recommendations and auto-resolve stale ones
  const { data: existingOpen } = await admin
    .from('deliverability_recommendations')
    .select('id, category, title, target_id')
    .eq('workspace_id', workspaceId)
    .eq('status', 'open');

  const recKey = recommendationKey;

  const existingMap = new Map<string, any>();
  for (const row of existingOpen || []) {
    existingMap.set(recKey(row), row);
  }

  const currentKeys = new Set<string>();
  const toInsert: any[] = [];
  const savedRecs: any[] = [];

  for (const f of findings) {
    const k = recKey(f);
    currentKeys.add(k);
    const match = existingMap.get(k);
    if (match) {
      const { data: updatedRow } = await admin
        .from('deliverability_recommendations')
        .update({
          cycle_id: cycle.id,
          severity: f.severity,
          title: f.title,
          description: f.description,
          action_type: f.action_type,
        })
        .eq('id', match.id)
        .select('*')
        .single();
      if (updatedRow) savedRecs.push(updatedRow);
    } else {
      toInsert.push({
        workspace_id: workspaceId,
        cycle_id: cycle.id,
        severity: f.severity,
        category: f.category,
        title: f.title,
        description: f.description,
        action_type: f.action_type,
        target_id: f.target_id,
        status: 'open',
      });
    }
  }

  if (toInsert.length > 0) {
    const { data: insertedRecs } = await admin
      .from('deliverability_recommendations')
      .insert(toInsert)
      .select('*');
    if (insertedRecs) savedRecs.push(...insertedRecs);
  }

  // Auto-resolve any previously open recommendations whose issue no longer exists
  const staleIds = (existingOpen || [])
    .filter((row: any) => !currentKeys.has(recKey(row)))
    .map((row: any) => row.id);
  if (staleIds.length > 0) {
    await admin
      .from('deliverability_recommendations')
      .update({ status: 'dismissed', resolved_at: new Date().toISOString() })
      .in('id', staleIds);
  }

  // Alerts: right away for a critical issue that is new this cycle, then at most a
  // daily reminder while critical issues stay open. Email and Slack are separate.
  const newCritical = findings.filter((f) => f.severity === 'critical' && !existingMap.has(recKey(f)));
  const alerts = await sendDeliverabilityAlerts(admin, {
    workspaceId,
    agent,
    cycleId: cycle.id,
    score: healthScore,
    critical: findings.filter((f) => f.severity === 'critical'),
    newCriticalCount: newCritical.length,
    warningsCount,
    signalsChecked,
  });

  return { cycle, recommendations: savedRecs, alerts };
}

export type AlertChannel = 'email' | 'slack';

export interface AlertOutcome {
  channel: AlertChannel;
  kind: 'new' | 'reminder';
  status: 'sent' | 'failed' | 'already_sent';
  error?: string;
}

function alertDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Claims an alert slot in reply_notification_logs; the unique (workspace_id, message_key) stops repeats. */
async function claimAlert(admin: any, workspaceId: string, messageKey: string, notify: string): Promise<'claimed' | 'taken' | 'error'> {
  const { data, error } = await admin
    .from('reply_notification_logs')
    .insert({
      workspace_id: workspaceId,
      message_key: messageKey,
      notify_email: notify,
      category: 'negative',
      status: 'failed',
      error_message: 'sending',
    })
    .select('id')
    .maybeSingle();
  if (error) return error.code === '23505' ? 'taken' : 'error';
  return data ? 'claimed' : 'error';
}

async function finishAlert(admin: any, workspaceId: string, messageKey: string, ok: boolean, err?: string) {
  await admin
    .from('reply_notification_logs')
    .update({ status: ok ? 'sent' : 'failed', error_message: ok ? null : (err || 'send_failed').slice(0, 300) })
    .eq('workspace_id', workspaceId)
    .eq('message_key', messageKey);
}

export async function sendDeliverabilityAlerts(
  admin: any,
  input: {
    workspaceId: string;
    agent: any;
    cycleId: string;
    score: number;
    critical: DeliverabilityFinding[];
    newCriticalCount: number;
    warningsCount: number;
    signalsChecked: number;
    now?: Date;
    fetchImpl?: typeof fetch;
  }
): Promise<AlertOutcome[]> {
  const { workspaceId, agent, critical } = input;
  if (critical.length === 0) return [];
  const kind: 'new' | 'reminder' = input.newCriticalCount > 0 ? 'new' : 'reminder';
  const day = alertDay(input.now);
  const reviewUrl = `${getAppUrl()}/dashboard/email?tab=agents`;
  const slackUrl = decryptSlackWebhook(agent.slack_webhook_url);
  const channels: Array<{ channel: AlertChannel; notify: string }> = [];
  if (agent.escalation_email) channels.push({ channel: 'email', notify: String(agent.escalation_email) });
  if (slackUrl) channels.push({ channel: 'slack', notify: 'slack' });

  const outcomes: AlertOutcome[] = [];
  for (const { channel, notify } of channels) {
    const dayKey = `deliv-alert:${agent.id}:day:${day}:${channel}`;
    let key: string;
    let alsoFinish: string | null = null;
    if (kind === 'new') {
      key = `deliv-alert:${agent.id}:new:${input.cycleId}:${channel}`;
      const claim = await claimAlert(admin, workspaceId, key, notify);
      if (claim === 'taken') {
        outcomes.push({ channel, kind, status: 'already_sent' });
        continue;
      }
      // Counts as today's alert too, so no reminder follows the same day.
      if ((await claimAlert(admin, workspaceId, dayKey, notify)) === 'claimed') alsoFinish = dayKey;
    } else {
      key = dayKey;
      const claim = await claimAlert(admin, workspaceId, key, notify);
      if (claim !== 'claimed') {
        // Already reminded today, or we can't record it: don't risk repeating.
        outcomes.push({ channel, kind, status: 'already_sent' });
        continue;
      }
    }

    let ok = false;
    let err: string | undefined;
    if (channel === 'slack') {
      const res = await postSlackWebhook(
        slackUrl!,
        buildDeliverabilitySlackMessage({
          score: input.score,
          critical,
          warningsCount: input.warningsCount,
          reminder: kind === 'reminder',
          reviewUrl,
        }),
        input.fetchImpl
      );
      ok = res.ok;
      err = res.error;
    } else {
      const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;background:#09090b;color:#f4f4f5;padding:24px;border-radius:12px;max-width:600px;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#f87171;font-weight:700;">ScalePods Deliverability Alert</div>
      <h2 style="margin:8px 0 12px;font-size:18px;color:#ffffff;">Workspace Health Score: ${input.score}/100</h2>
      <p style="margin:0 0 14px;font-size:13px;color:#a1a1aa;">${critical.length} critical risk(s)${kind === 'reminder' ? ' still open' : ''} and ${input.warningsCount} warning(s) across ${input.signalsChecked} signals.</p>
      <ul style="padding-left:18px;margin:0 0 18px;font-size:13px;color:#e4e4e7;">
        ${critical
          .map((f) => `<li style="margin-bottom:6px;"><strong>${escapeHtml(f.title)}:</strong> ${escapeHtml(f.description)}</li>`)
          .join('')}
      </ul>
      <a href="${reviewUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:13px;font-weight:600;">Review in Agents Hub</a>
    </div>`;
      try {
        const sent = await sendViaWorkspaceInbox({
          workspaceId,
          toEmail: notify,
          subject: `[ScalePods Deliverability ${kind === 'reminder' ? 'Reminder' : 'Alert'}] Score ${input.score}/100 (${critical.length} Critical)`,
          htmlBody,
        });
        ok = Boolean(sent.delivered);
        err = sent.error || undefined;
      } catch (e: any) {
        err = e?.message || 'email_failed';
      }
    }
    await finishAlert(admin, workspaceId, key, ok, err);
    if (alsoFinish) await finishAlert(admin, workspaceId, alsoFinish, ok, err);
    outcomes.push({ channel, kind, status: ok ? 'sent' : 'failed', ...(ok ? {} : { error: err }) });
  }
  return outcomes;
}
