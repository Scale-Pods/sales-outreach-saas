/**
 * Phase 2: AI Reply Agent Live Mail UAT Harness (Founder Test's Workspace)
 *
 * Subcommands:
 *   seed-live [--force-version-mismatch]       Verify build SHA, migrations 050/051, verified escalation recipient, single active agent, seed UAT-AGENT-<runId>
 *   start --confirm-recipients "a@x,b@y,c@z"   Activate campaign (requires exact allowlist confirmation)
 *   dispatch-loop                              Scoped dispatch ONLY for UAT-AGENT-<runId>
 *   status                                     Inspect inbound sync, triage, suppression, staged drafts, sign-off, escalation outbox, and reply alerts
 *   mode autopilot-delay                       Switch UAT-AGENT-<runId> to autopilot with 2m delay
 *   cleanup [--apply]                          Dry-run by default; --apply removes only tracked UAT-AGENT-* rows
 */
import fs from 'node:fs';
import { execSync } from 'node:child_process';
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

import { runDispatchPass } from '../lib/email/supabase-dispatch';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const FOUNDER_WORKSPACE_ID = '6fca95dd-4322-49dd-9f07-ddc857a300e2';
const SENDER_INBOX_EMAIL = 'naveen@scalepods.co';
const STATE_FILE = 'scripts/out/uat_reply_agent_live_state.json';

const sb = createClient(SUPABASE_URL, SERVICE_KEY);

function parseAllowlist(): Array<{ label: string; email: string }> {
  const raw = (process.env.UAT_RECIPIENTS || '').trim();
  if (!raw) throw new Error('UAT_RECIPIENTS is not set in .env.local');
  return raw
    .split(',')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [label, email] = pair.split(':').map((s) => s.trim());
      return { label: label || 'persona', email: (email || '').toLowerCase() };
    })
    .filter((x) => x.email.includes('@'));
}

async function checkBuildVersionAndMigrations(forceMismatch: boolean) {
  const localSha = execSync('git rev-parse HEAD').toString().trim();
  const baseUrl = (
    process.env.APP_PUBLIC_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'https://sales.scalepods.tech'
  ).replace(/\/+$/, '');

  let prodBuild: string | null = null;
  try {
    const res = await fetch(`${baseUrl}/api/email/health?details=1`, { cache: 'no-store' });
    if (res.ok) {
      const json: any = await res.json();
      prodBuild = json?.details?.build ?? null;
    }
  } catch {
    prodBuild = null;
  }

  console.log(`Build Check -> local HEAD=${localSha} | prod (${baseUrl}) build=${prodBuild || '(unavailable/non-admin)'}`);
  if (!prodBuild || prodBuild !== localSha) {
    if (!forceMismatch) {
      console.error(
        `REFUSED: Production build SHA (${prodBuild || 'unknown'}) differs from local HEAD (${localSha}). Deploy or pass --force-version-mismatch to override.`
      );
      process.exit(1);
    }
    console.warn(
      `WARNING (--force-version-mismatch): Proceeding despite build SHA mismatch (prod=${prodBuild || 'unknown'} vs local=${localSha}).`
    );
  }

  // Read-only probe for Migration 051 columns (`signature`, `low_info_replies`)
  const { error: m051Err } = await sb
    .from('workspace_agents')
    .select('signature, low_info_replies')
    .limit(1);
  if (m051Err) {
    console.error(
      `REFUSED: Migration 051 not applied (workspace_agents.signature / low_info_replies missing: ${m051Err.message}). Apply 050 & 051 first.`
    );
    process.exit(1);
  }

  // Read-only probe for Migration 050 (`global_blocklist.source` column + `reply_optout` check constraint)
  const { error: m050ColErr } = await sb.from('global_blocklist').select('source').limit(1);
  if (m050ColErr) {
    console.error(`REFUSED: global_blocklist.source missing (${m050ColErr.message}). Apply 047 & 050 first.`);
    process.exit(1);
  }
}

async function main() {
  const cmd = process.argv[2] || 'status';
  const args = process.argv.slice(3);

  if (cmd === 'seed-live') {
    const forceMismatch = args.includes('--force-version-mismatch');
    await checkBuildVersionAndMigrations(forceMismatch);

    const allowlist = parseAllowlist();
    // Refuse if any other active reply_agent matches Founder Test's Workspace
    const { data: activeAgents } = await sb
      .from('workspace_agents')
      .select('id, name, status, campaign_scope')
      .eq('workspace_id', FOUNDER_WORKSPACE_ID)
      .eq('agent_type', 'reply_agent')
      .eq('status', 'active');

    if ((activeAgents || []).length > 0) {
      console.error(
        'REFUSED: Pause all other active reply agents in Founder Test Workspace before seed-live. Currently active:',
        activeAgents
      );
      process.exit(1);
    }

    // Refuse if any allowlisted recipient is a connected inbox
    const { data: inboxes } = await sb
      .from('email_accounts')
      .select('id, email, user_id')
      .eq('workspace_id', FOUNDER_WORKSPACE_ID);
    const connectedEmails = new Set((inboxes || []).map((i: any) => String(i.email).toLowerCase()));
    const senderInbox = (inboxes || []).find(
      (i: any) => String(i.email).toLowerCase() === SENDER_INBOX_EMAIL
    );
    if (!senderInbox) throw new Error(`Sender inbox ${SENDER_INBOX_EMAIL} not found`);

    const personas = allowlist.filter((p) => !connectedEmails.has(p.email)).slice(0, 3);
    if (personas.length === 0) {
      throw new Error('No non-connected-inbox recipients found in UAT_RECIPIENTS');
    }

    // Read-only check: escalation address MUST already be a VERIFIED notification recipient in the target workspace
    const escalationEmail = allowlist[0].email;
    const { data: verifiedRec } = await sb
      .from('notification_recipients')
      .select('id, email, status, unsubscribed_at')
      .eq('workspace_id', FOUNDER_WORKSPACE_ID)
      .eq('scope', 'workspace')
      .ilike('email', escalationEmail)
      .eq('status', 'verified')
      .is('unsubscribed_at', null)
      .maybeSingle();

    if (!verifiedRec) {
      console.error(
        `REFUSED: Escalation address ${escalationEmail} is NOT a verified notification recipient in workspace ${FOUNDER_WORKSPACE_ID}. Verify it in Settings first (never auto-created/auto-verified by UAT).`
      );
      process.exit(1);
    }

    const runId = Date.now().toString(36);
    const smallKb = fs.readFileSync('fixtures/agent_kb_small.md', 'utf8');

    const { data: camp } = await sb
      .from('campaigns')
      .insert({
        workspace_id: FOUNDER_WORKSPACE_ID,
        created_by: senderInbox.user_id,
        name: `UAT-AGENT-${runId}`,
        status: 'draft',
        stop_on_reply: true,
        stop_on_auto_reply: true,
      })
      .select('id')
      .single();

    await sb.from('campaign_email_accounts').insert({
      workspace_id: FOUNDER_WORKSPACE_ID,
      campaign_id: camp!.id,
      email_account_id: senderInbox.id,
    });

    await sb.from('campaign_steps').insert({
      workspace_id: FOUNDER_WORKSPACE_ID,
      campaign_id: camp!.id,
      step_number: 1,
      delay_days: 0,
      subject: 'UAT: quick question about logistics software',
      body_html:
        '<p>Hi {{first_name}},</p><p>Quick question — are you evaluating warehouse dock scheduling software this quarter?</p><p>Best,<br/>Naveen</p><p><a href="{{unsubscribe_url}}">Unsubscribe</a></p>',
    });

    const leadIds: string[] = [];
    const clIds: string[] = [];
    for (const p of personas) {
      const { data: lead } = await sb
        .from('leads')
        .insert({
          workspace_id: FOUNDER_WORKSPACE_ID,
          email: p.email,
          first_name: p.label,
          last_name: 'UAT',
          company: `UAT-AGENT-${runId}`,
        })
        .select('id')
        .single();
      leadIds.push(lead!.id);

      const { data: cl } = await sb
        .from('campaign_leads')
        .insert({
          workspace_id: FOUNDER_WORKSPACE_ID,
          campaign_id: camp!.id,
          lead_id: lead!.id,
          status: 'pending',
          crm_status: 'lead',
        })
        .select('id')
        .single();
      clIds.push(cl!.id);
    }

    const { data: agent } = await sb
      .from('workspace_agents')
      .insert({
        workspace_id: FOUNDER_WORKSPACE_ID,
        name: `UAT-AGENT-${runId}`,
        agent_type: 'reply_agent',
        status: 'active',
        mode: 'review',
        campaign_scope: 'selected',
        campaign_ids: [camp!.id],
        skip_ooo: true,
        skip_auto_replies: true,
        skip_not_interested: true,
        max_auto_replies_per_lead: 2,
        reply_delay_minutes: 0,
        max_reply_age_hours: 24,
        signature: 'Naveen R, AcmeLogix Cloud',
        low_info_replies: 'review',
        calendar_link: 'https://cal.com/acmelogix/demo-15',
        tone_instructions: 'Concise, helpful executive B2B tone (2-4 sentences).',
        escalation_email: escalationEmail,
        escalation_triggers: ['interested', 'meeting_booked', 'human_handoff'],
      })
      .select('id')
      .single();

    await sb.from('agent_knowledge_files').insert({
      workspace_id: FOUNDER_WORKSPACE_ID,
      agent_id: agent!.id,
      filename: 'agent_kb_small.md',
      extracted_text: smallKb,
      size_bytes: smallKb.length,
    });

    const state = {
      runId,
      campaignId: camp!.id,
      agentId: agent!.id,
      senderInboxId: senderInbox.id,
      personas,
      leadIds,
      clIds,
    };
    fs.mkdirSync('scripts/out', { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

    console.log('Seeded live UAT (campaign is DRAFT — awaiting confirmation):');
    console.table(personas);
    console.log('Agent signature: "Naveen R, AcmeLogix Cloud" | low_info_replies: "review"');
    console.log('State saved to:', STATE_FILE);
    console.log(
      `Next: npx tsx scripts/uat_reply_agent_live.ts start --confirm-recipients "${personas.map((p) => p.email).join(',')}"`
    );
    return;
  }

  const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));

  if (cmd === 'start') {
    const idx = args.indexOf('--confirm-recipients');
    const confirmed = idx >= 0 ? (args[idx + 1] || '').split(',').map((s) => s.trim().toLowerCase()).sort() : [];
    const expected = (state.personas as Array<{ email: string }>).map((p) => p.email.toLowerCase()).sort();
    if (JSON.stringify(confirmed) !== JSON.stringify(expected)) {
      console.error('REFUSED: --confirm-recipients must exactly match:', expected.join(','));
      process.exit(1);
    }
    await sb.from('campaigns').update({ status: 'active' }).eq('id', state.campaignId);
    console.log(`Campaign ${state.campaignId} activated.`);
    return;
  }

  if (cmd === 'dispatch-loop') {
    const res = await runDispatchPass(undefined, { targetCampaignId: state.campaignId } as any);
    console.log('Scoped dispatch result:', res);
    return;
  }

  if (cmd === 'status') {
    const personaEmails = (state.personas as Array<{ email: string }>).map((p) => p.email.toLowerCase());
    const [msgs, runs, drafts, blocklist, deliveries] = await Promise.all([
      sb
        .from('messages')
        .select('id, direction, from_email, subject, detected_intent, ai_confidence, ai_triage_status, ai_triage_reason, received_at')
        .eq('campaign_id', state.campaignId)
        .order('created_at', { ascending: false }),
      sb
        .from('ai_agent_runs')
        .select('id, outcome, summary, confidence, inbound_message_id, created_at')
        .eq('agent_id', state.agentId)
        .order('created_at', { ascending: false }),
      sb
        .from('ai_reply_drafts')
        .select('id, status, scheduled_send_at, suggested_body, detected_intent, created_at')
        .eq('agent_id', state.agentId)
        .order('created_at', { ascending: false }),
      sb
        .from('global_blocklist')
        .select('value, source, reason, created_at')
        .eq('workspace_id', FOUNDER_WORKSPACE_ID)
        .in('value', personaEmails),
      sb
        .from('notification_deliveries')
        .select('id, recipient_email, purpose, status, dedupe_key, sent_at, created_at')
        .eq('workspace_id', FOUNDER_WORKSPACE_ID)
        .eq('campaign_id', state.campaignId)
        .order('created_at', { ascending: false }),
    ]);

    console.log('\n=== Inbound & Outbound Messages (Classification & Triage) ===');
    console.table(msgs.data || []);
    console.log('\n=== Suppression (global_blocklist) ===');
    console.table(blocklist.data || []);
    console.log('\n=== Agent Runs ===');
    console.table(runs.data || []);
    console.log('\n=== Staged Drafts (with Sign-off) ===');
    for (const d of drafts.data || []) {
      const lines = String(d.suggested_body || '').trim().split('\n');
      const signOff = lines[lines.length - 1] || '';
      console.log({ id: d.id, status: d.status, intent: d.detected_intent, signOff, preview: String(d.suggested_body || '').slice(0, 140) });
    }
    console.log('\n=== Escalation & Reply Alert Outbox Deliveries ===');
    console.table(deliveries.data || []);
    return;
  }

  if (cmd === 'mode' && args[0] === 'autopilot-delay') {
    await sb
      .from('workspace_agents')
      .update({ mode: 'autopilot', reply_delay_minutes: 2 })
      .eq('id', state.agentId);
    console.log(`Agent ${state.agentId} switched to autopilot with 2m delay.`);
    return;
  }

  if (cmd === 'cleanup') {
    const apply = args.includes('--apply');
    console.log(`Cleanup (${apply ? 'APPLY' : 'DRY-RUN'}) for UAT-AGENT-${state.runId}:`);
    console.log({ campaignId: state.campaignId, agentId: state.agentId, leadIds: state.leadIds, clIds: state.clIds });
    if (!apply) {
      console.log('Re-run with --apply to delete only these exact tracked IDs.');
      return;
    }
    await sb.from('ai_agent_runs').delete().eq('agent_id', state.agentId);
    await sb.from('ai_reply_drafts').delete().eq('agent_id', state.agentId);
    await sb.from('messages').delete().eq('campaign_id', state.campaignId);
    await sb.from('campaign_leads').delete().in('id', state.clIds);
    await sb.from('leads').delete().in('id', state.leadIds);
    await sb.from('campaign_email_accounts').delete().eq('campaign_id', state.campaignId);
    await sb.from('campaign_steps').delete().eq('campaign_id', state.campaignId);
    await sb.from('campaigns').delete().eq('id', state.campaignId);
    await sb.from('agent_knowledge_files').delete().eq('agent_id', state.agentId);
    await sb.from('workspace_agents').delete().eq('id', state.agentId);
    console.log('Cleanup complete. Remember to unpause your other Reply Agents in the UI.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
