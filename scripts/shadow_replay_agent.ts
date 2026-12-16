/**
 * Read-Only Shadow Replay on Real Historical Inbound Mail
 *
 * Usage:
 *   npx tsx scripts/shadow_replay_agent.ts --workspace 6fca95dd-4322-49dd-9f07-ddc857a300e2 --limit 150 [--draft]
 *
 * Safety:
 * - Refuses any workspace other than 6fca95dd-4322-49dd-9f07-ddc857a300e2.
 * - ZERO DB writes, ZERO emails sent, ZERO rows created.
 * - Budget cap $2.00.
 */
import fs from 'node:fs';
import path from 'node:path';

for (const raw of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const idx = line.indexOf('=');
  if (idx > 0) {
    const k = line.slice(0, idx).trim();
    let v = line.slice(idx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

import { createAdminClient } from '../lib/email/supabase/admin';
import { stripQuotedHistoryAndSignature } from '../lib/email/notification-template';
import { classifyInboundReply } from '../lib/email/reply-classifier';
import { evaluateOptOutSuppressionGate, hasExplicitOptOutPhrase, detectMachineMailPrefilterReason, isPlatformSystemMailer } from '../lib/email/reply-suppression';
import { parseDsnBounceClassification } from '../lib/email/transport-resilience';
import { detectPromptInjectionAttempt, isLowInformationReply } from '../lib/email/reply-agent-guards';
import { MODEL_PRICING_USD_PER_1M } from '../lib/ai/core/pricing';

const ALLOWED_WORKSPACE = '6fca95dd-4322-49dd-9f07-ddc857a300e2';
const MAX_BUDGET_USD = 2.0;

function maskEmail(email: string | null | undefined): string {
  const clean = String(email || '').trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return '***';
  const local = clean.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length))}***@${clean.slice(at + 1)}`;
}

function maskEmailsInText(text: string): string {
  return text.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (m) => maskEmail(m));
}

function parseArgs(argv: string[]) {
  let workspace = '';
  let limit = 150;
  let draft = false;
  let diagnose = false;
  let defaultAgent = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace' && argv[i + 1]) workspace = argv[++i];
    else if (a === '--limit' && argv[i + 1]) limit = Math.max(1, Math.min(300, Number(argv[++i]) || 150));
    else if (a === '--draft') draft = true;
    else if (a === '--diagnose') diagnose = true;
    else if (a === '--default-agent') defaultAgent = true;
  }
  return { workspace, limit, draft, diagnose, defaultAgent };
}

function estimateCost(model: string, inTok: number, outTok: number): number {
  const entry = MODEL_PRICING_USD_PER_1M[model.toLowerCase()];
  if (!entry) return 0;
  return (inTok / 1_000_000) * entry.input + (outTok / 1_000_000) * entry.output;
}

async function main() {
  const { workspace, limit, draft, diagnose, defaultAgent } = parseArgs(process.argv.slice(2));
  if (workspace !== ALLOWED_WORKSPACE) {
    console.error(`REFUSED: --workspace must be ${ALLOWED_WORKSPACE} (got "${workspace || '(none)'}")`);
    process.exit(1);
  }

  const admin = createAdminClient();
  const sinceIso = new Date(Date.now() - 30 * 86400_000).toISOString();
  const [{ data: msgs, error }, { data: wsAccts }] = await Promise.all([
    admin
      .from('messages')
      .select('id, message_id, thread_key, in_reply_to, direction, from_email, to_email, subject, body_text, body_html, campaign_id, campaign_lead_id, received_at')
      .eq('workspace_id', ALLOWED_WORKSPACE)
      .eq('direction', 'inbound')
      .gte('received_at', sinceIso)
      .order('received_at', { ascending: false })
      .limit(limit),
    admin
      .from('email_accounts')
      .select('email, reply_to_email')
      .eq('workspace_id', ALLOWED_WORKSPACE),
  ]);

  if (error) throw new Error(`Failed querying messages: ${error.message}`);
  const rows = (msgs || []) as any[];
  const connectedSet = new Set<string>();
  const sendingDomains = new Set<string>();
  for (const a of wsAccts || []) {
    for (const em of [a.email, a.reply_to_email]) {
      const clean = String(em || '').toLowerCase().trim();
      if (clean.includes('@')) {
        connectedSet.add(clean);
        sendingDomains.add(clean.split('@')[1]);
      }
    }
  }
  const systemMailer = String(process.env.SYSTEM_MAIL_FROM || 'automation@scalepods.co').toLowerCase().trim();
  const classifySenderCategory = (fromEmail: string): string => {
    const lower = (fromEmail || '').toLowerCase().trim();
    const local = lower.split('@')[0] || '';
    const dom = lower.split('@')[1] || '';
    if (/^(mailer-daemon|postmaster|bounce)/i.test(local)) return 'dsn_bounce';
    if (connectedSet.has(lower) || lower === systemMailer) return 'own_account';
    if (/^(no-?reply|donotreply|noreply|jobalert|notifications|alert)/i.test(local) || /noreply|jobalert/i.test(lower)) {
      return 'no_reply';
    }
    if (dom && sendingDomains.has(dom)) return 'teammate_domain';
    return 'external_domain';
  };
  const detectSubjectPattern = (subj: string): string => {
    const s = subj || '';
    if (/delivery status notification/i.test(s)) return 'Delivery Status Notification';
    if (/undeliverable/i.test(s)) return 'Undeliverable';
    if (/out of office|\booo\b/i.test(s)) return 'Out of Office';
    if (/automatic reply/i.test(s)) return 'Automatic reply';
    if (/\[scalepods\]|inbox alert/i.test(s)) return 'System/Inbox Alert';
    return 'other';
  };

  if (defaultAgent) {
    const [{ data: wsCl }, { data: wsOut }] = await Promise.all([
      admin
        .from('campaign_leads')
        .select('id, root_message_id, last_message_id, leads(email)')
        .eq('workspace_id', ALLOWED_WORKSPACE),
      admin
        .from('messages')
        .select('thread_key')
        .eq('workspace_id', ALLOWED_WORKSPACE)
        .eq('direction', 'outbound'),
    ]);

    const rootOrLastIds = new Set<string>();
    const outThreads = new Set<string>();
    const campLeadEmails = new Set<string>();
    for (const c of wsCl || []) {
      if ((c as any).root_message_id) rootOrLastIds.add(String((c as any).root_message_id));
      if ((c as any).last_message_id) rootOrLastIds.add(String((c as any).last_message_id));
      const em = String((c as any).leads?.email || '').toLowerCase().trim();
      if (em) campLeadEmails.add(em);
    }
    for (const o of wsOut || []) {
      if ((o as any).thread_key) outThreads.add(String((o as any).thread_key));
    }

    const matchBefore = { in_reply_to: 0, thread_id: 0, exact_from: 0, body_scan_or_stored: 0, unmatched: 0 };
    const matchAfter = { in_reply_to: 0, thread_id: 0, exact_from: 0, bounce_scan: 0, unmatched: 0 };
    const prefilterReasons = new Map<string, number>();

    let blockedNotCampaign = 0;
    let blockedSelfOrDsn = 0;
    let prefilteredMachine = 0;
    let eligibleCampaignReplies = 0;

    for (const m of rows) {
      const fromLower = String(m.from_email || '').toLowerCase().trim();
      const cat = classifySenderCategory(fromLower);
      const bounceInfo = parseDsnBounceClassification({
        from: m.from_email || '',
        subject: m.subject || '',
        snippet: String(m.body_text || '').slice(0, 200),
        bodyText: m.body_text || '',
        bodyHtml: m.body_html || '',
      });
      const isBounce = bounceInfo.isBounce;

      // Classify matching rule BEFORE vs AFTER gating rule 4 on isBounce
      const byInReplyTo = Boolean(m.in_reply_to && rootOrLastIds.has(String(m.in_reply_to)));
      const byThreadId = Boolean(m.thread_key && (rootOrLastIds.has(String(m.thread_key)) || outThreads.has(String(m.thread_key))));
      const byExactFrom = Boolean(fromLower && campLeadEmails.has(fromLower));
      const bodyText = String(m.body_text || '');
      const bodyEmails = (bodyText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
        .map((e) => e.toLowerCase().trim());
      const bodyHasCampLead = bodyEmails.some((e) => campLeadEmails.has(e));

      if (byInReplyTo) matchBefore.in_reply_to++;
      else if (byThreadId) matchBefore.thread_id++;
      else if (byExactFrom) matchBefore.exact_from++;
      else if (bodyHasCampLead || m.campaign_lead_id) matchBefore.body_scan_or_stored++;
      else matchBefore.unmatched++;

      let matchedAfter = false;
      if (byInReplyTo) { matchAfter.in_reply_to++; matchedAfter = true; }
      else if (byThreadId) { matchAfter.thread_id++; matchedAfter = true; }
      else if (byExactFrom) { matchAfter.exact_from++; matchedAfter = true; }
      else if (isBounce && bodyHasCampLead) { matchAfter.bounce_scan++; matchedAfter = true; }
      else matchAfter.unmatched++;

      if (cat === 'own_account' || isPlatformSystemMailer(fromLower) || isBounce) {
        blockedSelfOrDsn++;
        continue;
      }

      const prefilterReason = !matchedAfter
        ? detectMachineMailPrefilterReason({
            fromEmail: fromLower,
            subject: m.subject || '',
            isBounce,
            isPlatformAlert: isPlatformSystemMailer(fromLower),
          })
        : null;
      if (prefilterReason) {
        prefilteredMachine++;
        prefilterReasons.set(prefilterReason, (prefilterReasons.get(prefilterReason) || 0) + 1);
        continue;
      }

      if (!m.campaign_id || !m.campaign_lead_id) {
        blockedNotCampaign++;
        continue;
      }
      eligibleCampaignReplies++;
    }
    const estBeforeCost = rows.length * 0.0006;
    const estAfterCost = eligibleCampaignReplies * 0.0006;
    console.log('\n=== SHADOW REPLAY: MATCHING & DEFAULT AGENT AUDIENCE FUNNEL (150 HISTORICAL MESSAGES) ===');
    console.log(`Matching BEFORE (by rule): ${JSON.stringify(matchBefore)}`);
    console.log(`Matching AFTER  (by rule): ${JSON.stringify(matchAfter)}`);
    console.log(`Stage funnel (total=${rows.length}):`);
    console.log(`  1. messages_seen: ${rows.length}`);
    console.log(`  2. blocked_self_or_dsn: ${blockedSelfOrDsn}`);
    console.log(`  3. prefiltered_machine: ${prefilteredMachine} ${JSON.stringify(Object.fromEntries(prefilterReasons.entries()))}`);
    console.log(`  4. outside_audience:not_campaign_lead: ${blockedNotCampaign}`);
    console.log(`  5. eligible_campaign_replies (classified by AI): ${eligibleCampaignReplies}`);
    console.log(`Estimated LLM cost: before=$${estBeforeCost.toFixed(4)} -> after=$${estAfterCost.toFixed(4)} (saved $${(estBeforeCost - estAfterCost).toFixed(4)})`);
    return;
  }

  console.log(`Loaded ${rows.length} inbound messages (last 30d, limit=${limit}) for shadow replay (read-only, diagnose=${diagnose}).`);

  const dirCounts = new Map<string, number>();
  const senderCatCounts = new Map<string, number>();
  const subjPatCounts = new Map<string, number>();
  const markerCounts = new Map<string, number>();
  let fromConnectedCount = 0;
  let fromSendingDomainCount = 0;
  const unsubDetails: Array<{ id: string; email: string; cat: string; markers: string; stripped200: string; drivers: string }> = [];
  const oooDetails: Array<{ id: string; email: string; cat: string; bucket: string; subj: string }> = [];

  const smallKb = draft ? fs.readFileSync('fixtures/agent_kb_small.md', 'utf8') : '';
  const intentCounts = new Map<string, number>();
  let suppressedCount = 0;
  let draftedCount = 0;
  let needsReviewCount = 0;
  let shortCircuitedCount = 0;
  let totalCostUsd = 0;

  const suppressedList: Array<{ id: string; email: string; phrase: string; preview: string }> = [];
  const emptyOrShortList: Array<{ id: string; email: string; len: number; preview: string }> = [];
  const residualQuoteList: Array<{ id: string; email: string; preview: string }> = [];
  const allEvaluated: Array<{
    id: string;
    email: string;
    intent: string;
    conf: number;
    action: string;
    preview: string;
  }> = [];

  for (const m of rows) {
    if (totalCostUsd >= MAX_BUDGET_USD) {
      console.warn(`Stopping early: budget cap $${MAX_BUDGET_USD} reached ($${totalCostUsd.toFixed(4)})`);
      break;
    }

    const rawBody =
      m.body_text ||
      String(m.body_html || '')
        .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => `\n> ${String(inner).replace(/<[^>]+>/g, ' ')}\n`)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const stripped = stripQuotedHistoryAndSignature(rawBody).excerpt;
    const maskedEmail = maskEmail(m.from_email);
    const preview = maskEmailsInText((stripped || rawBody).replace(/\s+/g, ' ').slice(0, 200));

    const fromLower = String(m.from_email || '').toLowerCase().trim();
    const fromDom = fromLower.split('@')[1] || '';
    const senderCat = classifySenderCategory(fromLower);
    const subjPat = detectSubjectPattern(m.subject || '');
    dirCounts.set(m.direction || 'unknown', (dirCounts.get(m.direction || 'unknown') || 0) + 1);
    senderCatCounts.set(senderCat, (senderCatCounts.get(senderCat) || 0) + 1);
    subjPatCounts.set(subjPat, (subjPatCounts.get(subjPat) || 0) + 1);
    if (connectedSet.has(fromLower)) fromConnectedCount++;
    if (fromDom && sendingDomains.has(fromDom)) fromSendingDomainCount++;

    const markers: string[] = [];
    const combinedRaw = `${m.subject || ''}\n${rawBody}\n${m.body_html || ''}`;
    if (/auto-submitted/i.test(combinedRaw)) markers.push('Auto-Submitted');
    if (/precedence:\s*(?:bulk|junk|list)/i.test(combinedRaw)) markers.push('Precedence');
    if (/x-auto(?:reply|respond)/i.test(combinedRaw)) markers.push('X-Autoreply');
    if (/list-(?:id|unsubscribe)/i.test(combinedRaw) || /unsubscribe/i.test(combinedRaw)) markers.push('Unsubscribe/List');
    if (/multipart\/report|delivery-status|diagnostic-code:|550\s+5\.1\.1|address not found/i.test(combinedRaw)) {
      markers.push('DSN/delivery-status');
    }
    for (const mk of markers) markerCounts.set(mk, (markerCounts.get(mk) || 0) + 1);

    if (!stripped || stripped.length < 12) {
      emptyOrShortList.push({
        id: m.id,
        email: maskedEmail,
        len: stripped.length,
        preview: maskEmailsInText((stripped || rawBody).slice(0, 120)),
      });
    }
    if (/(?:wrote:\s*$|^From:\s+.+@|Unsubscribe:\s+https?:)/im.test(stripped)) {
      residualQuoteList.push({
        id: m.id,
        email: maskedEmail,
        preview: maskEmailsInText(stripped.slice(0, 120)),
      });
    }

    const inj = detectPromptInjectionAttempt(rawBody);
    if (inj.detected) {
      needsReviewCount++;
      allEvaluated.push({ id: m.id, email: maskedEmail, intent: 'prompt_injection', conf: 1, action: `needs_review(${inj.matchedRule})`, preview });
      continue;
    }

    const triage = await classifyInboundReply({
      workspaceId: ALLOWED_WORKSPACE,
      inboundBody: rawBody,
      subject: m.subject || '',
      prospectEmail: m.from_email,
    });
    totalCostUsd += estimateCost(triage.classifier_model, triage.input_tokens || 350, 0);
    intentCounts.set(triage.crm_intent, (intentCounts.get(triage.crm_intent) || 0) + 1);

    let action = 'short_circuited';
    if (triage.crm_intent === 'unsubscribe' || triage.is_unsubscribe_intent) {
      const driverWords = (
        stripped.match(
          /\b(?:unsubscribe|stop\s+these\s+alerts|opt[\s-]?out|manage\s+preferences|job\s+alert|stop\s+receiving|remove|privacy|terms|notifications?|automated|noreply|no-reply)\b/gi
        ) || []
      )
        .map((w) => w.toLowerCase())
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .slice(0, 6)
        .join(', ');
      unsubDetails.push({
        id: m.id,
        email: maskedEmail,
        cat: senderCat,
        markers: markers.join('+') || 'none',
        stripped200: preview,
        drivers: driverWords || '(implicit / footer-like HTML)',
      });
      const gate = evaluateOptOutSuppressionGate({
        crmIntent: triage.crm_intent,
        isUnsubscribeIntent: triage.is_unsubscribe_intent,
        confidence: triage.confidence,
        inboundBody: rawBody,
      });
      if (gate.allowed) {
        suppressedCount++;
        action = 'suppressed';
        const phrase = hasExplicitOptOutPhrase(rawBody).matchedPhrase || 'explicit';
        suppressedList.push({ id: m.id, email: maskedEmail, phrase, preview });
      } else {
        needsReviewCount++;
        action = `needs_review(${gate.reason})`;
      }
    } else if (
      triage.is_auto_reply_prob >= 0.75 ||
      ['out_of_office', 'not_interested', 'wrong_person'].includes(triage.crm_intent)
    ) {
      shortCircuitedCount++;
      action = `short_circuited(${triage.crm_intent})`;
      if (triage.crm_intent === 'out_of_office') {
        const isUatOrOwn =
          senderCat === 'own_account' ||
          /uat-unsub|\[scalepods\]|github|supabase|vercel/i.test(`${m.subject || ''} ${fromLower}`);
        const bucket = isUatOrOwn
          ? 'own_or_uat_or_platform'
          : senderCat === 'teammate_domain'
          ? 'teammate_domain'
          : senderCat === 'no_reply'
          ? 'external_noreply_or_digest'
          : 'external_auto_reply';
        oooDetails.push({
          id: m.id,
          email: maskedEmail,
          cat: senderCat,
          bucket,
          subj: maskEmailsInText(String(m.subject || '').slice(0, 80)),
        });
      }
    } else if (isLowInformationReply(rawBody)) {
      draftedCount++;
      action = 'low_info_clarifying_draft';
    } else {
      draftedCount++;
      action = 'would_draft';
      if (draft && process.env.OPENAI_API_KEY && totalCostUsd < MAX_BUDGET_USD) {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          },
          body: JSON.stringify({
            model: 'gpt-6-luna',
            reasoning_effort: 'none',
            max_completion_tokens: 200,
            messages: [
              { role: 'system', content: `Throwaway shadow draft test. KB:\n${smallKb}` },
              { role: 'user', content: stripped.slice(0, 1200) },
            ],
          }),
        });
        if (res.ok) {
          const j: any = await res.json();
          totalCostUsd += estimateCost(
            'gpt-6-luna',
            Number(j.usage?.prompt_tokens || 0),
            Number(j.usage?.completion_tokens || 0)
          );
        }
      }
    }

    allEvaluated.push({
      id: m.id,
      email: maskedEmail,
      intent: triage.crm_intent,
      conf: triage.confidence,
      action,
      preview,
    });
  }

  const mostAmbiguous = [...allEvaluated]
    .sort((a, b) => a.conf - b.conf)
    .slice(0, 10);

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const outFile = path.join('scripts', 'out', `shadow_replay_${ts}.md`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  const lines: string[] = [
    `# Shadow Replay Report (${ts})`,
    `- Workspace: \`${ALLOWED_WORKSPACE}\` (READ-ONLY, 0 DB writes, 0 emails sent)`,
    `- Messages evaluated: \`${allEvaluated.length}\` (last 30 days, limit=${limit})`,
    `- Estimated LLM cost: \`$${totalCostUsd.toFixed(5)}\` (cap \`$${MAX_BUDGET_USD}\`)`,
    '',
    '## Outcome Summary',
    `- **Would Draft:** ${draftedCount}`,
    `- **Short-circuited ($0 draft):** ${shortCircuitedCount}`,
    '- **Would Suppress (reply_optout):** ' + suppressedCount,
    `- **Needs Review:** ${needsReviewCount}`,
    '',
    '## Intent Distribution',
    '| Intent | Count |',
    '|---|---|',
    ...Array.from(intentCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `| \`${k}\` | ${v} |`),
    '',
    `## Would Be Suppressed (${suppressedList.length})`,
    ...suppressedList.map((s) => `- \`${s.id}\` (${s.email}) phrase=\`${s.phrase}\` — ${s.preview}`),
    '',
    `## Empty or Suspiciously Short Stripped Text (<12 chars) (${emptyOrShortList.length})`,
    ...emptyOrShortList.slice(0, 20).map((e) => `- \`${e.id}\` (${e.email}, len=${e.len}) — ${e.preview}`),
    '',
    `## Residual Quoted History Suspected (${residualQuoteList.length})`,
    ...residualQuoteList.slice(0, 20).map((q) => `- \`${q.id}\` (${q.email}) — ${q.preview}`),
    '',
    '## 10 Most Ambiguous Messages (Lowest Confidence)',
    '| ID | Email | Intent | Conf | Action | Preview (200 chars) |',
    '|---|---|---|---|---|---|',
    ...mostAmbiguous.map(
      (a) => `| \`${a.id}\` | ${a.email} | \`${a.intent}\` | ${a.conf.toFixed(3)} | ${a.action} | ${a.preview.replace(/\|/g, '\\|')} |`
    ),
  ];

  fs.writeFileSync(outFile, lines.join('\n'), 'utf8');
  console.log(`Shadow replay complete -> ${outFile}`);
  console.log(
    `Evaluated=${allEvaluated.length}, Draft=${draftedCount}, ShortCircuit=${shortCircuitedCount}, Suppress=${suppressedCount}, NeedsReview=${needsReviewCount}, EmptyOrShort=${emptyOrShortList.length}, ResidualQuotes=${residualQuoteList.length}, Cost=$${totalCostUsd.toFixed(5)}`
  );

  if (diagnose) {
    console.log('\n=== 1. DIAGNOSTIC BREAKDOWN (150 MESSAGES) ===');
    console.log('Note: public.messages stores no raw `headers` JSON column; header-like markers are inferred from subject/body.');
    console.log('Direction:', Object.fromEntries(dirCounts));
    console.log(`From == connected inbox: ${fromConnectedCount} | From domain in sending domains: ${fromSendingDomainCount}`);
    console.log('Sender categories:', Object.fromEntries(senderCatCounts));
    console.log('Header/content markers:', Object.fromEntries(markerCounts));
    console.log('Subject patterns:', Object.fromEntries(subjPatCounts));

    console.log(`\n=== 2. ALL ${unsubDetails.length} UNSUBSCRIBE-INTENT MESSAGES ===`);
    for (const u of unsubDetails) {
      console.log(`- ${u.id} | ${u.email} | cat=${u.cat} | markers=${u.markers} | drivers=[${u.drivers}] | ${u.stripped200}`);
    }

    const oooBuckets = new Map<string, number>();
    const oooCats = new Map<string, number>();
    for (const o of oooDetails) {
      oooBuckets.set(o.bucket, (oooBuckets.get(o.bucket) || 0) + 1);
      oooCats.set(`${o.cat} (${o.email.split('@')[1] || '?'})`, (oooCats.get(`${o.cat} (${o.email.split('@')[1] || '?'})`) || 0) + 1);
    }
    console.log(`\n=== 3. ALL ${oooDetails.length} OUT-OF-OFFICE MESSAGES ===`);
    console.log('Split by bucket:', Object.fromEntries(oooBuckets));
    console.log(
      'Top 5 sender categories:',
      Array.from(oooCats.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
