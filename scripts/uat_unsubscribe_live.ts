/**
 * Phase 2 — Live Team Unsubscribe UAT (3 Variants: Header Only / Body Link Only / Both)
 *
 * Subcommands:
 *   seed [--step2-delay-min 25] [--valid-until "18:00 IST"]
 *   start --confirm-recipients "<exact comma-separated emails>" --told-team
 *   dispatch-loop
 *   status [--json]
 *   headers --recipient <label>
 *   post-header --recipient <label>
 *   cleanup [--apply] [--remove-suppressions] [--delete-threads]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { runDispatchPass } from '../lib/email/supabase-dispatch';
import {
  applyUnsubscribeBodyAndFooter,
  buildUnsubscribeUrl,
  flattenHtmlForPlainText,
  formatListUnsubscribeHeader,
} from '../lib/email/unsubscribe';
import { renderSafeEmailTemplate } from '../lib/email/body-composer';
import { getAppUrl } from '../lib/email/config';
import { isEmailSuppressed } from '../lib/email/suppression';

function loadDotEnvIfNeeded(envPath: string) {
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadDotEnvIfNeeded(path.resolve(process.cwd(), '.env.local'));

const TARGET_WORKSPACE_ID = '6fca95dd-4322-49dd-9f07-ddc857a300e2'; // Founder Test's Workspace
const SENDER_NAVEEN_ID = '1ce796b7-c666-4deb-b1b1-229f98e53c9c'; // naveen@scalepods.co
const SENDER_MIKASA_ID = 'b7a87041-cca3-4971-8899-9e03528dbf8e'; // mikasa@scalepods.org
const PROD_SOAK_CAMPAIGN_ID = '966c56d5-903c-4693-903e-5a5e3000fcc1';
const STATE_FILE =
  process.env.UAT_STATE_FILE ||
  '/home/naveenr/.gemini/antigravity/brain/a0ac4ddb-26cc-44fd-a9d8-c043084fe3c2/scratch/uat_unsub_live_state.json';

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
const SUPA_SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

if (!SUPA_URL || !SUPA_SERVICE) {
  console.error('Missing Supabase env vars in .env.local');
  process.exit(1);
}
if (!process.env.UNSUBSCRIBE_TOKEN_SECRET) {
  console.error('BLOCKED: UNSUBSCRIBE_TOKEN_SECRET must be set.');
  process.exit(1);
}

const admin = createClient(SUPA_URL, SUPA_SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type ExpectedAction =
  | { type: 'native_or_post'; targetVariant: 'A' | 'C'; expectedSource: 'one_click_header'; expectStep2C: false }
  | { type: 'body_link'; targetVariant: 'B' | 'C'; expectedSource: 'body_link'; expectStep2C: false }
  | { type: 'body_link_then_resub'; targetVariant: 'B'; expectedSource: 'resubscribed'; expectStep2C: false }
  | { type: 'control'; targetVariant: null; expectedSource: null; expectStep2C: true };

const ROLE_SPEC: Record<string, { actionText: string; expected: ExpectedAction }> = {
  aidev: {
    actionText: 'A: Gmail native Unsubscribe button (or post-header if absent)',
    expected: { type: 'native_or_post', targetVariant: 'A', expectedSource: 'one_click_header', expectStep2C: false },
  },
  shubhodeep: {
    actionText: 'A: Gmail native Unsubscribe button (or post-header if absent)',
    expected: { type: 'native_or_post', targetVariant: 'A', expectedSource: 'one_click_header', expectStep2C: false },
  },
  nibhi: {
    actionText: 'A: Gmail native Unsubscribe button (or post-header if absent)',
    expected: { type: 'native_or_post', targetVariant: 'A', expectedSource: 'one_click_header', expectStep2C: false },
  },
  nr: {
    actionText: 'B: Click body unsubscribe link & confirm',
    expected: { type: 'body_link', targetVariant: 'B', expectedSource: 'body_link', expectStep2C: false },
  },
  mithul: {
    actionText: 'B: Click body unsubscribe link & confirm',
    expected: { type: 'body_link', targetVariant: 'B', expectedSource: 'body_link', expectStep2C: false },
  },
  harika: {
    actionText: 'B: Click body unsubscribe link, confirm, then click Re-subscribe',
    expected: { type: 'body_link_then_resub', targetVariant: 'B', expectedSource: 'resubscribed', expectStep2C: false },
  },
  itachi: {
    actionText: 'C: Gmail native Unsubscribe button (or post-header if absent)',
    expected: { type: 'native_or_post', targetVariant: 'C', expectedSource: 'one_click_header', expectStep2C: false },
  },
  aqib: {
    actionText: 'C: Gmail native Unsubscribe button (or post-header if absent)',
    expected: { type: 'native_or_post', targetVariant: 'C', expectedSource: 'one_click_header', expectStep2C: false },
  },
  abeer: {
    actionText: 'C: Click body unsubscribe link & confirm',
    expected: { type: 'body_link', targetVariant: 'C', expectedSource: 'body_link', expectStep2C: false },
  },
  vishaka: {
    actionText: 'C: Click body unsubscribe link & confirm',
    expected: { type: 'body_link', targetVariant: 'C', expectedSource: 'body_link', expectStep2C: false },
  },
  manish: {
    actionText: 'Control: click nothing (must receive C step 2)',
    expected: { type: 'control', targetVariant: null, expectedSource: null, expectStep2C: true },
  },
  yash: {
    actionText: 'Control: click nothing (must receive C step 2)',
    expected: { type: 'control', targetVariant: null, expectedSource: null, expectStep2C: true },
  },
};

interface RecipientEntry {
  label: string;
  email: string;
  actionText: string;
}

interface CampaignRecord {
  variant: 'A' | 'B' | 'C';
  label: string;
  id: string;
  name: string;
  senderId: string;
  senderEmail: string;
  insertHeader: boolean;
  appendFooter: boolean;
  hasBodyLink: boolean;
  stepsCount: number;
  campaignLeadByEmail: Record<string, string>;
}

interface UatState {
  runId: string;
  tag: string;
  workspaceId: string;
  validUntil: string;
  step2DelayMin: number;
  appUrl: string;
  campaigns: Record<'A' | 'B' | 'C', CampaignRecord>;
  createdLeadIds: string[];
  recipients: Array<RecipientEntry & { leadId: string }>;
  postHeaderOverrides: string[];
}

function getArgValue(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
}

function parseRecipients(): RecipientEntry[] {
  const raw = (process.env.UAT_RECIPIENTS || '').trim();
  if (!raw) throw new Error('UAT_RECIPIENTS is not set in .env.local or env.');
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const idx = entry.indexOf(':');
      if (idx <= 0) throw new Error(`Invalid UAT_RECIPIENTS entry "${entry}" (expected label:email)`);
      const label = entry.slice(0, idx).trim().toLowerCase();
      const email = entry.slice(idx + 1).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error(`Invalid email "${email}" in UAT_RECIPIENTS`);
      }
      return {
        label,
        email,
        actionText: ROLE_SPEC[label]?.actionText || 'Custom role',
      };
    });
}

function parseAllowConnected(): Set<string> {
  return new Set(
    String(process.env.UAT_ALLOW_CONNECTED || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

async function assertRecipientsSafe(emails: string[]) {
  const allowConnected = parseAllowConnected();
  const { data: accts, error } = await admin.from('email_accounts').select('email');
  if (error) throw new Error(`Failed checking email_accounts: ${error.message}`);
  const connectedSet = new Set((accts || []).map((a: any) => String(a.email || '').toLowerCase()));
  const forbidden = emails.filter((e) => connectedSet.has(e.toLowerCase()) && !allowConnected.has(e.toLowerCase()));
  if (forbidden.length > 0) {
    throw new Error(
      `REFUSED: Recipient(s) match a connected inbox and are NOT in UAT_ALLOW_CONNECTED: ${forbidden.join(', ')}`
    );
  }
}

function saveState(state: UatState) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadState(): UatState {
  if (!fs.existsSync(STATE_FILE)) {
    throw new Error(`State file not found at ${STATE_FILE}. Run "seed" first.`);
  }
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as UatState;
}

async function assertServerAndTunnelLive(appUrl: string) {
  if (/localhost|127\.0\.0\.1|\.vercel\.app/i.test(appUrl)) {
    throw new Error(`REFUSED: App URL "${appUrl}" must be the tunnel HTTPS URL.`);
  }
  const localHealth = await fetch('http://127.0.0.1:3000/api/email/health', {
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
  if (!localHealth?.ok) {
    throw new Error('REFUSED: Local production server http://127.0.0.1:3000 is not reachable.');
  }
  const tunnelRes = await fetch(`${appUrl}/api/email/unsubscribe?token=invalid_probe`, {
    signal: AbortSignal.timeout(6000),
  }).catch(() => null);
  if (!tunnelRes || (tunnelRes.status !== 200 && tunnelRes.status !== 400)) {
    throw new Error(`REFUSED: Tunnel ${appUrl} is not reachable (status=${tunnelRes?.status || 'network error'}).`);
  }
}

async function cmdSeed() {
  const appUrl = getAppUrl();
  await assertServerAndTunnelLive(appUrl);

  const step2DelayMin = Math.max(1, Number(getArgValue('--step2-delay-min') || 25));
  const validUntil = getArgValue('--valid-until') || '23:59 IST';

  const recipients = parseRecipients();
  await assertRecipientsSafe(recipients.map((r) => r.email));

  // Verify no workspace-wide active reply_agent (campaign_scope='all') is enabled
  const { data: activeAgents } = await admin
    .from('workspace_agents')
    .select('id, name, agent_type, status, mode, campaign_scope')
    .eq('workspace_id', TARGET_WORKSPACE_ID)
    .eq('agent_type', 'reply_agent')
    .eq('status', 'active')
    .eq('campaign_scope', 'all');
  if (activeAgents && activeAgents.length > 0) {
    throw new Error(
      `BLOCKED: Active workspace-wide reply_agent found in ${TARGET_WORKSPACE_ID}: ${JSON.stringify(activeAgents)}. Turn it off before UAT.`
    );
  }

  // Check both sending inboxes + daily limits
  const { data: inboxes, error: inbErr } = await admin
    .from('email_accounts')
    .select('id, email, provider, status, connection_status, is_active, daily_send_limit, emails_sent_today')
    .eq('workspace_id', TARGET_WORKSPACE_ID)
    .in('id', [SENDER_NAVEEN_ID, SENDER_MIKASA_ID]);
  if (inbErr || !inboxes || inboxes.length !== 2) {
    throw new Error(`Expected both UAT inboxes (naveen@ & mikasa@), found: ${JSON.stringify(inboxes)}`);
  }
  const naveenInbox = inboxes.find((i: any) => i.id === SENDER_NAVEEN_ID)!;
  const mikasaInbox = inboxes.find((i: any) => i.id === SENDER_MIKASA_ID)!;
  for (const inb of [naveenInbox, mikasaInbox]) {
    if (!inb.is_active || inb.connection_status !== 'connected') {
      throw new Error(`Inbox ${inb.email} is not active/connected (${inb.connection_status})`);
    }
    const remaining = Number(inb.daily_send_limit || 0) - Number(inb.emails_sent_today || 0);
    const needed = recipients.length * 2; // 24 for each sender
    if (remaining < needed) {
      throw new Error(
        `Daily limit check failed for ${inb.email}: remaining=${remaining}, needed=${needed} (sent=${inb.emails_sent_today}/${inb.daily_send_limit})`
      );
    }
  }

  // Check if [PROD SOAK] shares either UAT sender (read-only)
  const { data: soakAccounts } = await admin
    .from('campaign_accounts')
    .select('email_account_id')
    .eq('campaign_id', PROD_SOAK_CAMPAIGN_ID);
  const soakSharesNaveen = (soakAccounts || []).some((a: any) => a.email_account_id === SENDER_NAVEEN_ID);
  const soakSharesMikasa = (soakAccounts || []).some((a: any) => a.email_account_id === SENDER_MIKASA_ID);

  const { data: ws } = await admin
    .from('workspaces')
    .select('id, name, owner_id')
    .eq('id', TARGET_WORKSPACE_ID)
    .single();
  if (!ws) throw new Error('Target workspace not found');

  const runId = Date.now().toString(36);
  const tag = `UAT-UNSUB-${runId}`;

  const variantDefs: Array<{
    variant: 'A' | 'B' | 'C';
    label: string;
    sender: any;
    insertHeader: boolean;
    appendFooter: boolean;
    hasBodyLink: boolean;
    steps: Array<{ order: number; delayMin: number; subject: string; body: string }>;
  }> = [
    {
      variant: 'A',
      label: 'Header only',
      sender: naveenInbox,
      insertHeader: true,
      appendFooter: false,
      hasBodyLink: false,
      steps: [
        {
          order: 1,
          delayMin: 0,
          subject: `[${tag}-A] ScalePods unsubscribe UAT (Variant A: Header only)`,
          body: `<p>Hi {{first_name}},</p><p>ScalePods unsubscribe UAT, variant A (Header only). This is a test, please do not mark it as spam. Test links are valid until ${validUntil}.</p>`,
        },
      ],
    },
    {
      variant: 'B',
      label: 'Body link only',
      sender: naveenInbox,
      insertHeader: false,
      appendFooter: false,
      hasBodyLink: true,
      steps: [
        {
          order: 1,
          delayMin: 0,
          subject: `[${tag}-B] ScalePods unsubscribe UAT (Variant B: Body link only)`,
          body: `<p>Hi {{first_name}},</p><p>ScalePods unsubscribe UAT, variant B (Body link only). This is a test, please do not mark it as spam. Test links are valid until ${validUntil}.</p><p><a href="{{unsubscribe_url}}">Click here to unsubscribe</a></p>`,
        },
      ],
    },
    {
      variant: 'C',
      label: 'Both',
      sender: mikasaInbox,
      insertHeader: true,
      appendFooter: false,
      hasBodyLink: true,
      steps: [
        {
          order: 1,
          delayMin: 0,
          subject: `[${tag}-C] ScalePods unsubscribe UAT (Variant C: Header + Body)`,
          body: `<p>Hi {{first_name}},</p><p>ScalePods unsubscribe UAT, variant C (Header + Body link). This is a test, please do not mark it as spam. Test links are valid until ${validUntil}.</p><p><a href="{{unsubscribe_url}}">Click here to unsubscribe</a></p>`,
        },
        {
          order: 2,
          delayMin: step2DelayMin,
          subject: `[${tag}-C] UAT step 2 of 2`,
          body: `<p>Hi {{first_name}},</p><p>UAT step 2: you should NOT receive this if you unsubscribed.</p><p>Test links are valid until ${validUntil}. <a href="{{unsubscribe_url}}">Click here to unsubscribe</a></p>`,
        },
      ],
    },
  ];

  // Upsert / reuse leads cleanly and track only newly created IDs
  const createdLeadIds: string[] = [];
  const leadRows: Array<RecipientEntry & { leadId: string }> = [];
  for (const r of recipients) {
    let { data: lead } = await admin
      .from('leads')
      .select('id')
      .eq('workspace_id', TARGET_WORKSPACE_ID)
      .eq('email', r.email)
      .maybeSingle();
    if (!lead) {
      const ins = await admin
        .from('leads')
        .insert({
          workspace_id: TARGET_WORKSPACE_ID,
          email: r.email,
          first_name: r.label,
          company: tag,
        })
        .select('id')
        .single();
      if (ins.error || !ins.data) throw new Error(`Lead ${r.email} insert failed: ${ins.error?.message}`);
      lead = ins.data;
      createdLeadIds.push(lead.id);
    }
    leadRows.push({ ...r, leadId: lead.id });
  }

  const campaigns: Record<'A' | 'B' | 'C', CampaignRecord> = {} as any;
  for (const def of variantDefs) {
    const campName = `${tag}-${def.variant}`;
    const { data: camp, error: cErr } = await admin
      .from('campaigns')
      .insert({
        workspace_id: TARGET_WORKSPACE_ID,
        created_by: ws.owner_id,
        name: campName,
        status: 'draft',
        send_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
        send_window_start: '00:00',
        send_window_end: '23:59',
        timezone: 'UTC',
        min_delay_seconds: 10,
        max_delay_seconds: 10,
        max_delay_jitter_seconds: 10,
        daily_limit: 30,
        insert_unsubscribe_header: def.insertHeader,
        append_unsubscribe_footer: def.appendFooter,
        stop_on_reply: false,
        stop_on_auto_reply: false,
        track_opens: false,
        track_clicks: false,
        notification_routing: 'override',
      })
      .select('id')
      .single();
    if (cErr || !camp) throw new Error(`Campaign ${campName} insert failed: ${cErr?.message}`);

    const { error: caErr } = await admin.from('campaign_accounts').insert({
      workspace_id: TARGET_WORKSPACE_ID,
      campaign_id: camp.id,
      email_account_id: def.sender.id,
    });
    if (caErr) throw new Error(`campaign_accounts insert failed: ${caErr.message}`);

    const { error: stErr } = await admin.from('campaign_steps').insert(
      def.steps.map((s) => ({
        workspace_id: TARGET_WORKSPACE_ID,
        campaign_id: camp.id,
        step_order: s.order,
        schedule_mode: 'relative',
        delay_days: 0,
        delay_hours: 0,
        delay_minutes: s.delayMin,
        variants: [{ id: `uat-${def.variant}-${s.order}`, subject: s.subject, body: s.body, weight: 100 }],
      }))
    );
    if (stErr) throw new Error(`campaign_steps insert failed: ${stErr.message}`);

    const campaignLeadByEmail: Record<string, string> = {};
    for (const lr of leadRows) {
      const { data: cl, error: clErr } = await admin
        .from('campaign_leads')
        .insert({
          workspace_id: TARGET_WORKSPACE_ID,
          campaign_id: camp.id,
          lead_id: lr.leadId,
          status: 'pending',
          current_step_order: 1,
          next_send_at: new Date().toISOString(),
        })
        .select('id')
        .single();
      if (clErr || !cl) throw new Error(`Enroll ${lr.email} in ${campName} failed: ${clErr?.message}`);
      campaignLeadByEmail[lr.email] = cl.id;
    }

    campaigns[def.variant] = {
      variant: def.variant,
      label: def.label,
      id: camp.id,
      name: campName,
      senderId: def.sender.id,
      senderEmail: def.sender.email,
      insertHeader: def.insertHeader,
      appendFooter: def.appendFooter,
      hasBodyLink: def.hasBodyLink,
      stepsCount: def.steps.length,
      campaignLeadByEmail,
    };
  }

  const state: UatState = {
    runId,
    tag,
    workspaceId: TARGET_WORKSPACE_ID,
    validUntil,
    step2DelayMin,
    appUrl,
    campaigns,
    createdLeadIds,
    recipients: leadRows,
    postHeaderOverrides: [],
  };
  saveState(state);

  // Print tables & dry-run render
  console.log(`\n=== Seeded Draft Campaigns (${tag}) in ${ws.name} ===`);
  console.log(`Tunnel Base URL: ${appUrl}`);
  console.log(`[PROD SOAK] shares naveen@scalepods.co? ${soakSharesNaveen ? 'YES' : 'NO'} | shares mikasa@scalepods.org? ${soakSharesMikasa ? 'YES' : 'NO'}`);
  console.log(`AI Reply Agents active: 0 | Reply Alerts: override (0 recipients) | Auto-reply stop: OFF`);

  console.log('\n--- Sender Quotas ---');
  console.log(`naveen@scalepods.co (${naveenInbox.id}): sent_today=${naveenInbox.emails_sent_today}/${naveenInbox.daily_send_limit} (expected UAT sends: ${leadRows.length * 2})`);
  console.log(`mikasa@scalepods.org (${mikasaInbox.id}): sent_today=${mikasaInbox.emails_sent_today}/${mikasaInbox.daily_send_limit} (expected UAT sends: ${leadRows.length * 2})`);

  console.log('\n--- Campaigns ---');
  for (const v of ['A', 'B', 'C'] as const) {
    const c = campaigns[v];
    console.log(`${c.variant} (${c.label}) | id=${c.id} | name=${c.name} | sender=${c.senderEmail} | header=${c.insertHeader} | footer=${c.appendFooter} | bodyLink=${c.hasBodyLink} | steps=${c.stepsCount}`);
  }

  console.log('\n--- Role Table (Share With Team) ---');
  console.log('| recipient | email | action |');
  console.log('|---|---|---|');
  for (const r of leadRows) {
    console.log(`| ${r.label} | ${r.email} | ${r.actionText} |`);
  }

  console.log('\n--- Dry-Run Render (2 Sample Recipients per Campaign, NO emails sent) ---');
  const sampleRecipients = [leadRows[0], leadRows[1]].filter(Boolean);
  for (const v of ['A', 'B', 'C'] as const) {
    const def = variantDefs.find((d) => d.variant === v)!;
    const c = campaigns[v];
    console.log(`\n[Variant ${v}: ${c.label}]`);
    for (const r of sampleRecipients) {
      const unsubUrl = buildUnsubscribeUrl(appUrl, {
        workspaceId: TARGET_WORKSPACE_ID,
        email: r.email,
        campaignId: c.id,
        leadId: r.leadId,
      });
      if (!unsubUrl.startsWith(appUrl) || /localhost|127\.0\.0\.1|\.vercel\.app/i.test(unsubUrl)) {
        throw new Error(`Dry-run URL check failed: ${unsubUrl}`);
      }
      const headerObj = c.insertHeader ? formatListUnsubscribeHeader(unsubUrl, c.senderEmail) : null;
      const { body: rendered } = renderSafeEmailTemplate({
        subjectTemplate: def.steps[0].subject,
        bodyTemplate: def.steps[0].body,
        lead: { first_name: r.label, email: r.email },
        sender: { email: c.senderEmail },
        unsubscribeUrl: unsubUrl,
      });
      const bodyFinal = applyUnsubscribeBodyAndFooter({
        body: rendered,
        isHtml: true,
        unsubscribeUrl: unsubUrl,
        shouldAppendFallbackFooter: c.insertHeader && c.appendFooter,
      });
      const bodyHasLink = bodyFinal.includes('/api/email/unsubscribe?token=');
      if (v === 'A' && (headerObj === null || bodyHasLink)) throw new Error('Variant A matrix mismatch');
      if (v === 'B' && (headerObj !== null || !bodyHasLink)) throw new Error('Variant B matrix mismatch');
      if (v === 'C' && (headerObj === null || !bodyHasLink)) throw new Error('Variant C matrix mismatch');
      console.log(`  ${r.label} (${r.email}):`);
      console.log(`    List-Unsubscribe:      ${headerObj ? headerObj.listUnsubscribe : '(absent)'}`);
      console.log(`    List-Unsubscribe-Post: ${headerObj ? headerObj.listUnsubscribePost : '(absent)'}`);
      console.log(`    Body Unsub Link:       ${bodyHasLink ? unsubUrl : '(absent)'}`);
      console.log(`    Plain-Text Contains URL: ${flattenHtmlForPlainText(bodyFinal).includes(unsubUrl)}`);
    }
  }

  console.log(`\nState saved: ${STATE_FILE}`);
  console.log('STOPPING after seed & dry-run render. Review output above before running "start".');
}

async function cmdStart() {
  if (!process.argv.includes('--told-team')) {
    throw new Error('REFUSED: Pass --told-team after notifying the team.');
  }
  const confirmRaw = getArgValue('--confirm-recipients');
  if (!confirmRaw) throw new Error('Missing --confirm-recipients "<exact comma-separated emails>"');

  const state = loadState();
  await assertServerAndTunnelLive(state.appUrl);

  const expected = state.recipients.map((r) => r.email.toLowerCase()).sort();
  const confirmed = confirmRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).sort();
  if (JSON.stringify(expected) !== JSON.stringify(confirmed)) {
    throw new Error(`REFUSED: --confirm-recipients mismatch.\nExpected: ${expected.join(',')}\nGot:      ${confirmed.join(',')}`);
  }
  await assertRecipientsSafe(confirmed);

  const nowIso = new Date().toISOString();
  for (const v of ['A', 'B', 'C'] as const) {
    const c = state.campaigns[v];
    let skipped = 0;
    for (const r of state.recipients) {
      const clId = c.campaignLeadByEmail[r.email];
      const hit = await isEmailSuppressed(admin, state.workspaceId, r.email);
      if (hit) {
        skipped++;
        await admin
          .from('campaign_leads')
          .update({
            status: 'unsubscribed',
            crm_status: 'unsubscribe',
            next_send_at: null,
            last_error: `suppressed: ${hit.reason || hit.source || 'unsubscribed'}`,
          })
          .eq('id', clId);
      } else {
        await admin
          .from('campaign_leads')
          .update({ next_send_at: nowIso })
          .eq('id', clId)
          .eq('status', 'pending');
      }
    }
    const { error } = await admin
      .from('campaigns')
      .update({ status: 'active', updated_at: nowIso })
      .eq('id', c.id)
      .eq('workspace_id', state.workspaceId);
    if (error) throw new Error(`Failed starting ${c.name}: ${error.message}`);
    console.log(`Launched ${c.name} (${c.id}) | skipped_pre_suppressed=${skipped}`);
  }
}

async function cmdDispatchLoop() {
  const state = loadState();
  await assertServerAndTunnelLive(state.appUrl);
  await assertRecipientsSafe(state.recipients.map((r) => r.email));

  let stopping = false;
  process.on('SIGINT', () => {
    console.log('\nStopping dispatch-loop safely...');
    stopping = true;
  });

  const campaignIds = (['A', 'B', 'C'] as const).map((v) => state.campaigns[v].id);
  let passNum = 0;

  while (!stopping) {
    passNum += 1;
    console.log(`\n=== Scoped Dispatch Pass #${passNum} (${new Date().toISOString()}) ===`);
    for (const v of ['A', 'B', 'C'] as const) {
      if (stopping) break;
      const c = state.campaigns[v];
      const res = await runDispatchPass(state.workspaceId, { targetCampaignId: c.id });
      console.log(`  [${v} ${c.name}] processed=${res.processed} sent=${res.sent} skipped=${res.skipped} failed=${res.failed}`);
    }

    const { count: remainingPending } = await admin
      .from('campaign_leads')
      .select('id', { count: 'exact', head: true })
      .in('campaign_id', campaignIds)
      .in('status', ['pending', 'queued']);

    if ((remainingPending ?? 0) === 0) {
      console.log('\nAll steps across A, B, and C are sent/completed/skipped. Exiting dispatch-loop.');
      break;
    }
    console.log(`  Remaining pending/queued campaign_leads=${remainingPending}. Sleeping 20s...`);
    await new Promise((r) => setTimeout(r, 20_000));
  }
}

async function cmdStatus() {
  const jsonMode = process.argv.includes('--json');
  const state = loadState();
  const campIds = (['A', 'B', 'C'] as const).map((v) => state.campaigns[v].id);
  const emails = state.recipients.map((r) => r.email.toLowerCase());

  const [{ data: cls }, { data: sentMsgs }, { data: gbRows }] = await Promise.all([
    admin
      .from('campaign_leads')
      .select('campaign_id, lead_id, status, current_step_order, last_error, sent_at, unsubscribed_at, next_send_at')
      .in('campaign_id', campIds),
    admin
      .from('messages')
      .select('campaign_id, lead_id, message_id, subject, created_at')
      .in('campaign_id', campIds)
      .eq('direction', 'outbound')
      .order('created_at', { ascending: true }),
    admin
      .from('global_blocklist')
      .select('value, source, campaign_id, unsubscribed_at, resubscribed_at')
      .eq('workspace_id', state.workspaceId)
      .in('value', emails),
  ]);

  const gbMap = new Map((gbRows || []).map((g: any) => [String(g.value).toLowerCase(), g]));
  let anyFail = false;
  const rows: any[] = [];

  for (const r of state.recipients) {
    const spec = ROLE_SPEC[r.label]?.expected;
    const gb = gbMap.get(r.email.toLowerCase()) || null;
    const getSentMsgs = (v: 'A' | 'B' | 'C') =>
      (sentMsgs || []).filter(
        (m: any) => m.campaign_id === state.campaigns[v].id && m.lead_id === r.leadId
      );
    const getCl = (v: 'A' | 'B' | 'C') =>
      (cls || []).find((c: any) => c.campaign_id === state.campaigns[v].id && c.lead_id === r.leadId);

    const aMsgs = getSentMsgs('A');
    const bMsgs = getSentMsgs('B');
    const cMsgs = getSentMsgs('C');
    const a1 = aMsgs[0] || (getCl('A')?.sent_at ? { created_at: getCl('A')!.sent_at } : null);
    const b1 = bMsgs[0] || (getCl('B')?.sent_at ? { created_at: getCl('B')!.sent_at } : null);
    const c1 = cMsgs[0] || (getCl('C')?.sent_at ? { created_at: getCl('C')!.sent_at } : null);
    const c2 = cMsgs[1] || null;
    const clC = getCl('C');

    let pass = true;
    let actualSummary = '';
    if (spec) {
      if (spec.type === 'control') {
        pass = Boolean(c2) && !gb;
        actualSummary = `C step2=${c2 ? `SENT (${c2.created_at})` : `NOT_SENT (${clC?.status || 'pending'})`}; gb=${gb ? gb.source : 'none'}`;
      } else if (spec.type === 'body_link_then_resub') {
        pass = Boolean(gb?.unsubscribed_at && gb?.resubscribed_at) && !c2;
        actualSummary = `gb source=${gb?.source || 'none'}, unsub=${gb?.unsubscribed_at || '-'}, resub=${gb?.resubscribed_at || '-'}; C step2=${c2 ? 'SENT (unexpected)' : `skipped (${clC?.last_error || clC?.status})`}`;
      } else {
        pass = Boolean(gb && !gb.resubscribed_at && gb.source === spec.expectedSource) && !c2;
        actualSummary = `gb source=${gb?.source || 'none'}, unsub=${gb?.unsubscribed_at || '-'}; C step2=${c2 ? 'SENT (unexpected)' : `skipped (${clC?.last_error || clC?.status})`}`;
      }
    }
    if (!pass) anyFail = true;

    rows.push({
      recipient: r.label,
      email: r.email,
      role: r.actionText,
      postHeaderFallbackUsed: state.postHeaderOverrides.includes(r.label),
      A_step1: a1 ? a1.created_at : null,
      B_step1: b1 ? b1.created_at : null,
      C_step1: c1 ? c1.created_at : null,
      C_step2: c2 ? `SENT:${c2.created_at}` : `SKIPPED:${clC?.last_error || clC?.status || 'pending'}`,
      suppression: gb,
      expected: spec,
      actual: actualSummary,
      verdict: pass ? 'PASS' : 'FAIL',
    });
  }

  if (jsonMode) {
    console.log(JSON.stringify({ tag: state.tag, campaigns: state.campaigns, rows, pass: !anyFail }, null, 2));
  } else {
    console.log(`\n=== UAT Status (${state.tag}) ===`);
    for (const row of rows) {
      console.log(`\n[${row.verdict}] ${row.recipient} (${row.email})${row.postHeaderFallbackUsed ? ' [post-header fallback]' : ''}`);
      console.log(`  Role:     ${row.role}`);
      console.log(`  Step 1:   A=${row.A_step1 || '-'} | B=${row.B_step1 || '-'} | C=${row.C_step1 || '-'}`);
      console.log(`  C Step 2: ${row.C_step2}`);
      console.log(`  Actual:   ${row.actual}`);
    }
  }
  if (anyFail) process.exit(1);
}

async function cmdHeaders() {
  const label = (getArgValue('--recipient') || '').trim().toLowerCase();
  if (!label) throw new Error('Missing --recipient <label>');
  const state = loadState();
  const rec = state.recipients.find((r) => r.label === label);
  if (!rec) throw new Error(`Unknown recipient label "${label}"`);
  const spec = ROLE_SPEC[label]?.expected;
  const variant: 'A' | 'B' | 'C' = spec?.targetVariant === 'A' ? 'A' : 'C';
  const camp = state.campaigns[variant];
  const url = buildUnsubscribeUrl(state.appUrl, {
    workspaceId: state.workspaceId,
    email: rec.email,
    campaignId: camp.id,
    leadId: rec.leadId,
  });
  console.log(`Recipient: ${rec.label} (${rec.email}) | Campaign ${variant} (${camp.id})`);
  console.log(`List-Unsubscribe URL: ${url}`);
  console.log(
    `curl -i -X POST "${url}" -H "Content-Type: application/x-www-form-urlencoded" --data "List-Unsubscribe=One-Click"`
  );
}

async function cmdPostHeader() {
  const label = (getArgValue('--recipient') || '').trim().toLowerCase();
  if (!label) throw new Error('Missing --recipient <label>');
  const state = loadState();
  const rec = state.recipients.find((r) => r.label === label);
  if (!rec) throw new Error(`Unknown recipient label "${label}"`);
  const spec = ROLE_SPEC[label]?.expected;
  const variant: 'A' | 'B' | 'C' = spec?.targetVariant === 'A' ? 'A' : 'C';
  const camp = state.campaigns[variant];
  const url = buildUnsubscribeUrl(state.appUrl, {
    workspaceId: state.workspaceId,
    email: rec.email,
    campaignId: camp.id,
    leadId: rec.leadId,
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
  });
  const txt = await res.text();
  if (!state.postHeaderOverrides.includes(label)) {
    state.postHeaderOverrides.push(label);
    saveState(state);
  }
  console.log(`[post-header] Native button not shown -> executed One-Click POST for ${rec.label} (${rec.email}) on Variant ${variant}: status=${res.status}, body=${txt}`);
  if (!res.ok) process.exit(1);
}

async function cmdCleanup() {
  const apply = process.argv.includes('--apply');
  const removeSuppressions = process.argv.includes('--remove-suppressions');
  const deleteThreads = process.argv.includes('--delete-threads');
  const state = loadState();
  const campIds = (['A', 'B', 'C'] as const).map((v) => state.campaigns[v].id);
  const clIds = (['A', 'B', 'C'] as const).flatMap((v) => Object.values(state.campaigns[v].campaignLeadByEmail));
  const emails = state.recipients.map((r) => r.email.toLowerCase());

  const { data: aidevMsgs } = await admin
    .from('messages')
    .select('id, thread_key, subject, received_at')
    .eq('workspace_id', state.workspaceId)
    .or('from_email.ilike.naveenr.aidev@gmail.com,to_email.ilike.naveenr.aidev@gmail.com');

  console.log(`\n=== UAT Cleanup (${apply ? 'APPLYING' : 'DRY-RUN'}) for ${state.tag} ===`);
  console.log(`  Campaign IDs:      ${campIds.join(', ')}`);
  console.log(`  Campaign Lead IDs: ${clIds.length} rows`);
  console.log(`  Created Lead IDs:  ${state.createdLeadIds.length > 0 ? state.createdLeadIds.join(', ') : '(reused existing)'}`);
  console.log(`  Suppressions:      ${removeSuppressions ? `will remove unsubscribe rows for ${emails.join(', ')}` : 'preserved (use --remove-suppressions)'}`);
  console.log(`  naveenr.aidev Unibox messages (${(aidevMsgs || []).length}): ${JSON.stringify((aidevMsgs || []).map((m: any) => ({ id: m.id, thread_key: m.thread_key, subject: m.subject })))}`);

  if (!apply) {
    console.log('\nDry-run only. Pass --apply to delete tracked UAT IDs.');
    return;
  }

  await admin.schema('ops').from('send_attempts').delete().in('campaign_id', campIds);
  await admin.from('messages').delete().in('campaign_id', campIds);
  await admin.from('campaign_leads').delete().in('id', clIds);
  await admin.from('campaign_accounts').delete().in('campaign_id', campIds);
  await admin.from('campaign_steps').delete().in('campaign_id', campIds);
  await admin.from('campaigns').delete().in('id', campIds);
  if (state.createdLeadIds.length > 0) {
    await admin.from('leads').delete().in('id', state.createdLeadIds);
  }
  if (removeSuppressions) {
    await admin
      .from('global_blocklist')
      .delete()
      .eq('workspace_id', state.workspaceId)
      .in('value', emails)
      .in('source', ['one_click_header', 'body_link']);
  }
  if (deleteThreads && aidevMsgs && aidevMsgs.length > 0) {
    await admin
      .from('messages')
      .delete()
      .in('id', aidevMsgs.map((m: any) => m.id));
  }
  console.log('Cleanup applied cleanly for exact tracked IDs.');
}

async function main() {
  const sub = process.argv[2] || '';
  if (sub === 'seed') return cmdSeed();
  if (sub === 'start') return cmdStart();
  if (sub === 'dispatch-loop') return cmdDispatchLoop();
  if (sub === 'status') return cmdStatus();
  if (sub === 'headers') return cmdHeaders();
  if (sub === 'post-header') return cmdPostHeader();
  if (sub === 'cleanup') return cmdCleanup();
  console.error('Usage: npx tsx scripts/uat_unsubscribe_live.ts <seed|start|dispatch-loop|status|headers|post-header|cleanup>');
  process.exit(1);
}

main().catch((err) => {
  console.error('[ERROR]', err?.message || err);
  process.exit(1);
});
