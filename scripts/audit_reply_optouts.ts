import fs from 'node:fs';
import path from 'node:path';

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

import { createAdminClient } from '../lib/email/supabase/admin';
import { stripQuotedHistoryAndSignature } from '../lib/email/notification-template';
import { hasExplicitOptOutPhrase } from '../lib/email/reply-suppression';

function maskEmail(email: string | null | undefined): string {
  const clean = String(email || '').trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return '***';
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseArgs(argv: string[]) {
  let days = 30;
  let revertCsv: string | null = null;
  let apply = false;
  let outPath = path.join('scripts', 'out', 'optout_audit.csv');

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days' && argv[i + 1]) {
      days = Math.max(1, Number(argv[++i]) || 30);
    } else if (a === '--revert' && argv[i + 1]) {
      revertCsv = argv[++i];
    } else if (a === '--apply') {
      apply = true;
    } else if (a === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    }
  }
  return { days, revertCsv, apply, outPath };
}

function parseCsvRows(content: string): Array<Record<string, string>> {
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        cells.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur);
    return cells;
  };

  const headers = parseLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });
    return row;
  });
}

async function runRevert(csvPath: string, apply: boolean) {
  const admin = createAdminClient();
  const abs = path.isAbsolute(csvPath) ? csvPath : path.join(process.cwd(), csvPath);
  if (!fs.existsSync(abs)) {
    console.error(`CSV not found: ${abs}`);
    process.exit(1);
  }
  const rows = parseCsvRows(fs.readFileSync(abs, 'utf8'));
  const targets = rows.filter((r) => r.would_still_suppress === 'N' && r.blocklist_id);

  console.log(`=== Opt-Out Revert (${apply ? 'APPLY' : 'DRY-RUN'}) ===`);
  console.log(`Total CSV rows: ${rows.length}, rows eligible to revert (would_still_suppress=N): ${targets.length}`);

  for (const r of targets) {
    console.log(
      `- [${apply ? 'REVERTING' : 'WOULD REVERT'}] blocklist_id=${r.blocklist_id} workspace=${r.workspace_id} email=${r.masked_email} campaign_lead_id=${r.campaign_lead_id || 'none'} reason=${r.audit_reason}`
    );
    if (!apply) continue;

    await admin
      .from('global_blocklist')
      .delete()
      .eq('id', r.blocklist_id)
      .eq('workspace_id', r.workspace_id);

    if (r.campaign_lead_id) {
      await admin
        .from('campaign_leads')
        .update({
          status: 'replied',
          crm_status: 'lead',
          unsubscribed_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', r.campaign_lead_id)
        .eq('workspace_id', r.workspace_id)
        .eq('status', 'unsubscribed');
    }
  }
}

async function runAudit(days: number, outPath: string) {
  const admin = createAdminClient();
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  // Read-only query across all workspaces for reply-classifier suppression rows in last N days
  let rows: any[] = [];
  const withSource = await admin
    .from('global_blocklist')
    .select('id, workspace_id, value, type, reason, source, created_at')
    .eq('type', 'email')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(500);

  if (withSource.error && withSource.error.code === '42703') {
    const withoutSource = await admin
      .from('global_blocklist')
      .select('id, workspace_id, value, type, reason, created_at')
      .eq('type', 'email')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(500);
    if (withoutSource.error) {
      throw new Error(`Failed querying global_blocklist: ${withoutSource.error.message}`);
    }
    rows = withoutSource.data || [];
  } else if (withSource.error) {
    throw new Error(`Failed querying global_blocklist: ${withSource.error.message}`);
  } else {
    rows = withSource.data || [];
  }

  // Filter to reply-classifier suppression rows (exclude token/link unsubscribes, manual, bounces)
  const classifierRows = rows.filter((r) => {
    const src = String(r.source || '').toLowerCase();
    const reason = String(r.reason || '').toLowerCase();
    if (src === 'reply_optout') return true;
    if (
      src === 'body_link' ||
      src === 'header_one_click' ||
      src === 'unsubscribe_link' ||
      src === 'manual' ||
      src === 'hard_bounce'
    ) {
      return false;
    }
    return (
      reason === 'unsubscribed' ||
      reason.startsWith('auto_suppressed_by_gemini_decision_1')
    );
  });

  const csvHeader = [
    'blocklist_id',
    'workspace_id',
    'masked_email',
    'lead_id',
    'campaign_lead_id',
    'message_id',
    'created_at',
    'source',
    'reason',
    'would_still_suppress',
    'audit_reason',
  ];
  const csvLines = [csvHeader.join(',')];

  let stillSuppressCount = 0;
  let falsePositiveCount = 0;

  for (const r of classifierRows) {
    const email = String(r.value || '').toLowerCase().trim();
    const masked = maskEmail(email);

    // Find matching inbound message(s) for this workspace + sender email
    const { data: msgs } = await admin
      .from('messages')
      .select('id, message_id, lead_id, campaign_lead_id, subject, body_text, body_html, received_at')
      .eq('workspace_id', r.workspace_id)
      .eq('direction', 'inbound')
      .ilike('from_email', email)
      .order('received_at', { ascending: false })
      .limit(3);

    const latestMsg = msgs && msgs.length > 0 ? msgs[0] : null;
    let leadId = latestMsg?.lead_id || '';
    let campaignLeadId = latestMsg?.campaign_lead_id || '';

    if (!leadId) {
      const { data: leadRow } = await admin
        .from('leads')
        .select('id')
        .eq('workspace_id', r.workspace_id)
        .ilike('email', email)
        .limit(1)
        .maybeSingle();
      leadId = leadRow?.id || '';
    }
    if (leadId && !campaignLeadId) {
      const { data: clRow } = await admin
        .from('campaign_leads')
        .select('id')
        .eq('workspace_id', r.workspace_id)
        .eq('lead_id', leadId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      campaignLeadId = clRow?.id || '';
    }

    let wouldStillSuppress: 'Y' | 'N' = 'N';
    let auditReason = 'no_inbound_message_found';

    if (latestMsg) {
      const rawBody =
        latestMsg.body_text ||
        String(latestMsg.body_html || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ');
      const stripped = stripQuotedHistoryAndSignature(rawBody).excerpt;
      const phrase = hasExplicitOptOutPhrase(rawBody);
      if (phrase.matched) {
        wouldStillSuppress = 'Y';
        auditReason = `explicit_phrase:${phrase.matchedPhrase}`;
        stillSuppressCount++;
      } else {
        wouldStillSuppress = 'N';
        auditReason = stripped
          ? 'no_explicit_optout_phrase_in_stripped_new_text'
          : 'empty_after_stripping_quotes_and_footer';
        falsePositiveCount++;
      }
    } else {
      falsePositiveCount++;
    }

    const rowCells = [
      r.id,
      r.workspace_id,
      masked,
      leadId,
      campaignLeadId,
      latestMsg?.message_id || latestMsg?.id || '',
      r.created_at || '',
      r.source || '(null)',
      r.reason || '',
      wouldStillSuppress,
      auditReason,
    ];
    csvLines.push(rowCells.map(csvEscape).join(','));
  }

  const absOut = path.isAbsolute(outPath) ? outPath : path.join(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, `${csvLines.join('\n')}\n`, 'utf8');

  console.log(`=== Reply Opt-Out Read-Only Audit (last ${days} days) ===`);
  console.log(`Scanned global_blocklist rows: ${rows.length}`);
  console.log(`Reply-classifier suppression candidates: ${classifierRows.length}`);
  console.log(`- would_still_suppress=Y: ${stillSuppressCount}`);
  console.log(`- would_still_suppress=N: ${falsePositiveCount}`);
  console.log(`CSV written: ${absOut}`);
  for (const line of csvLines) {
    console.log(line);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.revertCsv) {
    await runRevert(args.revertCsv, args.apply);
  } else {
    await runAudit(args.days, args.outPath);
  }
}

main().catch((err) => {
  console.error('audit_reply_optouts failed:', err);
  process.exit(1);
});
