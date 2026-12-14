/**
 * Read-only backlog preview script for Phase 0 inspection.
 * Never mutates any rows or sends any emails.
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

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
    process.env[k] = v;
  }
}

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const sb = createClient(url, key);

async function main() {
  const now = new Date();
  const nowIso = now.toISOString();
  console.log(`=== ScalePods Backlog Preview (${nowIso}) ===\n`);

  // 1. Active campaigns & due campaign_leads per campaign
  const { data: activeCampaigns, error: campErr } = await sb
    .from('campaigns')
    .select('id, workspace_id, name, status')
    .eq('status', 'active');

  if (campErr) {
    console.log('Active campaigns error:', campErr.message);
  } else {
    console.log(`Active campaigns: ${(activeCampaigns || []).length}`);
    for (const c of activeCampaigns || []) {
      const { data: dueRows, count: dueCount, error: dueErr } = await sb
        .from('campaign_leads')
        .select('id, leads(email)', { count: 'exact' })
        .eq('campaign_id', c.id)
        .in('status', ['pending', 'in_progress'])
        .or(`next_send_at.is.null,next_send_at.lte.${nowIso}`)
        .limit(500);
      const domainCounts = new Map<string, number>();
      for (const row of dueRows || []) {
        const leadObj = Array.isArray((row as any).leads) ? (row as any).leads[0] : (row as any).leads;
        const email = String(leadObj?.email || '').trim().toLowerCase();
        const domain = email.includes('@') ? email.split('@')[1] : 'unknown';
        domainCounts.set(domain, (domainCounts.get(domain) || 0) + 1);
      }
      const domainSummary = Array.from(domainCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([d, n]) => `${d}:${n}`)
        .join(', ');
      console.log(
        `  - ${c.name} (${c.id.slice(0, 8)}..., ws=${c.workspace_id.slice(0, 8)}...): due_leads=${
          dueErr ? `err:${dueErr.message}` : dueCount ?? 0
        }${domainSummary ? ` | domains=[${domainSummary}]` : ''}`
      );
    }
  }

  // 2. Inbound messages not yet processed (no classification / no agent run) by age bucket
  console.log('\nInbound messages (last 7 days) by age bucket:');
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const { data: inboundMsgs, error: msgErr } = await sb
    .from('messages')
    .select('id, created_at, received_at, intent, ai_triage_status')
    .eq('direction', 'inbound')
    .gte('created_at', sevenDaysAgo)
    .order('created_at', { ascending: false })
    .limit(500);

  if (msgErr) {
    // Fallback without optional columns if schema differs
    const { data: basicMsgs, error: basicErr } = await sb
      .from('messages')
      .select('id, created_at, received_at')
      .eq('direction', 'inbound')
      .gte('created_at', sevenDaysAgo)
      .order('created_at', { ascending: false })
      .limit(500);
    if (basicErr) {
      console.log('Inbound messages error:', basicErr.message);
    } else {
      const buckets = { lt_1h: 0, h1_to_24h: 0, gt_24h: 0 };
      for (const m of basicMsgs || []) {
        const ts = new Date(m.received_at || m.created_at).getTime();
        const ageHrs = (now.getTime() - ts) / 3_600_000;
        if (ageHrs < 1) buckets.lt_1h++;
        else if (ageHrs <= 24) buckets.h1_to_24h++;
        else buckets.gt_24h++;
      }
      console.log(`  Total inbound (7d): ${(basicMsgs || []).length} -> <1h=${buckets.lt_1h}, 1-24h=${buckets.h1_to_24h}, >24h=${buckets.gt_24h}`);
    }
  } else {
    const buckets = { lt_1h: 0, h1_to_24h: 0, gt_24h: 0 };
    const unprocessed = { lt_1h: 0, h1_to_24h: 0, gt_24h: 0 };
    for (const m of inboundMsgs || []) {
      const ts = new Date(m.received_at || m.created_at).getTime();
      const ageHrs = (now.getTime() - ts) / 3_600_000;
      const isUnprocessed = !m.intent && !m.ai_triage_status;
      if (ageHrs < 1) {
        buckets.lt_1h++;
        if (isUnprocessed) unprocessed.lt_1h++;
      } else if (ageHrs <= 24) {
        buckets.h1_to_24h++;
        if (isUnprocessed) unprocessed.h1_to_24h++;
      } else {
        buckets.gt_24h++;
        if (isUnprocessed) unprocessed.gt_24h++;
      }
    }
    console.log(
      `  All inbound (7d): ${(inboundMsgs || []).length} (<1h=${buckets.lt_1h}, 1-24h=${buckets.h1_to_24h}, >24h=${buckets.gt_24h})`
    );
    console.log(
      `  Unprocessed:      <1h=${unprocessed.lt_1h}, 1-24h=${unprocessed.h1_to_24h}, >24h=${unprocessed.gt_24h}`
    );
  }

  // 3. Pending notification deliveries
  console.log('\nNotification deliveries:');
  const { data: notifPending, error: notifErr } = await sb
    .from('notification_deliveries')
    .select('status')
    .in('status', ['pending', 'retry_scheduled', 'sending']);
  if (notifErr) {
    console.log('  notification_deliveries:', notifErr.message);
  } else {
    console.log(`  Pending/retrying deliveries: ${(notifPending || []).length}`);
  }

  // 4. Connected email accounts sync age summary
  const { data: accs } = await sb
    .from('email_accounts')
    .select('id, email, status, connection_status, last_synced_at')
    .eq('is_active', true);
  let neverSynced = 0;
  let staleGt15m = 0;
  let fresh = 0;
  for (const a of accs || []) {
    if (!a.last_synced_at) neverSynced++;
    else if (now.getTime() - new Date(a.last_synced_at).getTime() > 15 * 60_000) staleGt15m++;
    else fresh++;
  }
  console.log(`\nActive email accounts (${(accs || []).length}): fresh=${fresh}, stale(>15m)=${staleGt15m}, never_synced=${neverSynced}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
