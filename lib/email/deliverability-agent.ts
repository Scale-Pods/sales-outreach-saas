import dns from 'node:dns';
import { createAdminClient } from './supabase/admin';
import { getAppUrl } from './config';
import { sendViaWorkspaceInbox } from './reply-notifications';
import { llmFetch } from '@/lib/platform/llm-usage';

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

async function checkDomainDnsSignals(domain: string): Promise<{
  spfValid: boolean;
  dmarcValid: boolean;
}> {
  const resolver = dns.promises;
  const txtRecords = await withTimeout(resolver.resolveTxt(domain), 2500, [] as string[][]);
  const flatTxt = txtRecords.map((arr) => arr.join('')).join('\n');
  const spfValid = /v=spf1/i.test(flatTxt);

  const dmarcRecords = await withTimeout(
    resolver.resolveTxt(`_dmarc.${domain}`),
    2500,
    [] as string[][]
  );
  const flatDmarc = dmarcRecords.map((arr) => arr.join('')).join('\n');
  const dmarcValid = /v=DMARC1/i.test(flatDmarc);

  return { spfValid, dmarcValid };
}

async function checkDomainBlacklists(domain: string): Promise<string[]> {
  const skipDomains = new Set(['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'ethereal.email', 'example.com']);
  if (skipDomains.has(domain.toLowerCase())) return [];

  const resolver = dns.promises;
  const lists = ['dbl.spamhaus.org', 'multi.surbl.org'];
  const listedOn: string[] = [];

  for (const rbl of lists) {
    const ips = await withTimeout(resolver.resolve4(`${domain}.${rbl}`), 2000, [] as string[]);
    // Spamhaus returns 127.0.1.x for real listings; 127.255.255.x means public resolver blocked
    const realHit = ips.some((ip) => ip.startsWith('127.0.1.') || (rbl !== 'dbl.spamhaus.org' && ip.startsWith('127.0.')));
    if (realHit) {
      listedOn.push(rbl);
    }
  }
  return listedOn;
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
    admin
      .from('campaign_leads')
      .select('id, campaign_id, assigned_account_id, status')
      .eq('workspace_id', workspaceId),
    admin
      .from('campaign_steps')
      .select('id, campaign_id, subject, body_html, body_text')
      .eq('workspace_id', workspaceId),
  ]);

  const findings: DeliverabilityFinding[] = [];
  let signalsChecked = 0;

  // 1. DNS & Blacklist checks for unique active sending domains
  const activeAccounts = (accounts || []).filter((a: any) => a.is_active !== false);
  const uniqueDomains = Array.from(
    new Set(
      activeAccounts
        .map((a: any) => String(a.email || '').split('@')[1]?.toLowerCase().trim())
        .filter(Boolean)
    )
  );

  for (const domain of uniqueDomains.slice(0, 10)) {
    signalsChecked += 2; // DNS + Blacklist
    const dnsStatus = await checkDomainDnsSignals(domain);
    if (!dnsStatus.spfValid || !dnsStatus.dmarcValid) {
      findings.push({
        severity: 'warning',
        category: 'dns',
        title: `Incomplete DNS Auth on ${domain}`,
        description: `Missing ${!dnsStatus.spfValid ? 'SPF' : ''}${
          !dnsStatus.spfValid && !dnsStatus.dmarcValid ? ' & ' : ''
        }${!dnsStatus.dmarcValid ? 'DMARC' : ''} TXT record for ${domain}.`,
        action_type: 'none',
        target_id: null,
      });
    }

    const rblHits = await checkDomainBlacklists(domain);
    if (rblHits.length > 0) {
      findings.push({
        severity: 'critical',
        category: 'blacklist',
        title: `Domain ${domain} listed on DNSBL`,
        description: `${domain} appeared on ${rblHits.join(', ')}. Pause sending from this domain until delisted.`,
        action_type: 'none',
        target_id: null,
      });
    }
  }

  // Tracking domain CNAME checks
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
    }
  }

  // 2. Inbox Health & Bounce Rate checks
  const leadsList = campaignLeads || [];
  for (const acc of accounts || []) {
    signalsChecked += 1;
    const isDegraded =
      acc.connection_status === 'needs_reconnect' ||
      (acc.is_active !== false && acc.connection_status && acc.connection_status !== 'connected');

    if (isDegraded) {
      findings.push({
        severity: 'critical',
        category: 'inbox_health',
        title: `Disconnected / Degraded Inbox: ${acc.email}`,
        description: `Mailbox ${acc.email} has status "${acc.connection_status || 'error'}". Pause inbox to prevent failed sends.`,
        action_type: 'pause_inbox',
        target_id: acc.id,
      });
    }

    const accLeads = leadsList.filter((l: any) => l.assigned_account_id === acc.id);
    const bouncedCount = accLeads.filter((l: any) => l.status === 'bounced').length;
    if (accLeads.length >= 5 && bouncedCount / accLeads.length >= 0.02) {
      const pct = ((bouncedCount / accLeads.length) * 100).toFixed(1);
      findings.push({
        severity: 'critical',
        category: 'bounce_rate',
        title: `High Bounce Rate on ${acc.email} (${pct}%)`,
        description: `${bouncedCount} of ${accLeads.length} leads bounced on ${acc.email} (>= 2% threshold).`,
        action_type: 'pause_inbox',
        target_id: acc.id,
      });
    }
  }

  // 3. Campaign Bounce & Copy Spam-Risk Scan
  for (const camp of campaigns || []) {
    signalsChecked += 1;
    const campLeads = leadsList.filter((l: any) => l.campaign_id === camp.id);
    const campBounces = campLeads.filter((l: any) => l.status === 'bounced').length;
    if (campLeads.length >= 5 && campBounces / campLeads.length >= 0.02) {
      const pct = ((campBounces / campLeads.length) * 100).toFixed(1);
      findings.push({
        severity: 'critical',
        category: 'bounce_rate',
        title: `Campaign "${camp.name}" Bounce Spike (${pct}%)`,
        description: `${campBounces} bounces across ${campLeads.length} leads. Pause campaign to protect domain reputation.`,
        action_type: 'pause_campaign',
        target_id: camp.id,
      });
    }

    if (camp.status === 'active' || camp.status === 'draft') {
      const steps = (campaignSteps || []).filter((s: any) => s.campaign_id === camp.id);
      for (const step of steps) {
        signalsChecked += 1;
        const combined = `${step.subject || ''} ${step.body_text || step.body_html || ''}`;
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
  const healthScore = Math.max(0, Math.min(100, 100 - criticalCount * 18 - warningsCount * 7));

  // 5. Synthesize executive summary via gpt-6-luna (fallback to deterministic markdown)
  let summaryMarkdown = `### Workspace Deliverability Score: **${healthScore}/100**\n\n- **Signals Checked:** ${signalsChecked}\n- **Critical Risks:** ${criticalCount}\n- **Warnings:** ${warningsCount}\n\n`;
  if (findings.length === 0) {
    summaryMarkdown += 'All checked inboxes, DNS records, and campaign copy look healthy.';
  } else {
    summaryMarkdown += findings
      .map((f) => `- **[${f.severity.toUpperCase()}] ${f.title}:** ${f.description}`)
      .join('\n');
  }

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
        const res = await llmFetch({ feature: 'email.deliverability', workspaceId })('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(payload),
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

  const recKey = (r: { category: string; title: string; target_id?: string | null }) =>
    `${r.category}::${r.title}::${r.target_id || ''}`;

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

  // Send alert email if critical issues found & escalation_email configured
  if (criticalCount > 0 && agent.escalation_email) {
    const dedupKey = `deliv-alert:${cycle.id}`;
    const agentsUrl = `${getAppUrl()}/dashboard/email?tab=agents`;
    const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;background:#09090b;color:#f4f4f5;padding:24px;border-radius:12px;max-width:600px;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#f87171;font-weight:700;">ScalePods Deliverability Alert</div>
      <h2 style="margin:8px 0 12px;font-size:18px;color:#ffffff;">Workspace Health Score: ${healthScore}/100</h2>
      <p style="margin:0 0 14px;font-size:13px;color:#a1a1aa;">${criticalCount} critical risk(s) and ${warningsCount} warning(s) detected across ${signalsChecked} signals.</p>
      <ul style="padding-left:18px;margin:0 0 18px;font-size:13px;color:#e4e4e7;">
        ${findings
          .filter((f) => f.severity === 'critical')
          .map((f) => `<li style="margin-bottom:6px;"><strong>${escapeHtml(f.title)}:</strong> ${escapeHtml(f.description)}</li>`)
          .join('')}
      </ul>
      <a href="${agentsUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:13px;font-weight:600;">Review in Agents Hub</a>
    </div>`;

    const sent = await sendViaWorkspaceInbox({
      workspaceId,
      toEmail: agent.escalation_email,
      subject: `[ScalePods Deliverability Alert] Score ${healthScore}/100 (${criticalCount} Critical)`,
      htmlBody,
    });

    await admin.from('reply_notification_logs').insert({
      workspace_id: workspaceId,
      notification_key: dedupKey,
      category: 'negative',
      recipient_email: agent.escalation_email,
      status: sent.delivered ? 'sent' : 'failed',
      error_message: sent.error || null,
    });
  }

  return { cycle, recommendations: savedRecs };
}
