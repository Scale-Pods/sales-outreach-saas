/**
 * Phase 1 — Multi-Tenant Unsubscribe UAT Harness
 * (NO real email sent; real DB logic + real HTTP routes + stubbed dryRunTransport)
 *
 * Usage:
 *   npx tsx scripts/uat_unsubscribe_multitenant.ts [--keep]
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { runDispatchPass, type DispatchDryRunContext } from '../lib/email/supabase-dispatch';
import { flattenHtmlForPlainText, verifyUnsubscribeToken } from '../lib/email/unsubscribe';
import { recordWorkspaceUnsubscribe } from '../lib/email/suppression';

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

const KEEP = process.argv.includes('--keep');
const BASE_URL = (process.env.UAT_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
const SUPA_ANON =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '';
const SUPA_SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

if (!SUPA_URL || !SUPA_ANON || !SUPA_SERVICE) {
  console.error('Missing Supabase env vars in .env.local');
  process.exit(1);
}
if (!process.env.UNSUBSCRIBE_TOKEN_SECRET) {
  console.error('Missing UNSUBSCRIBE_TOKEN_SECRET');
  process.exit(1);
}

const admin = createClient(SUPA_URL, SUPA_SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function extractTokenFromUrl(urlStr: string): string {
  const u = new URL(urlStr);
  return u.searchParams.get('token') || '';
}

function extractUrlsFromHtml(html: string): string[] {
  const urls: string[] = [];
  const re = /href=(["'])(.*?)\1/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    urls.push(m[2]);
  }
  return urls;
}

async function signInBearer(email: string, password: string): Promise<string> {
  const client: SupabaseClient = createClient(SUPA_URL, SUPA_ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session?.access_token) {
    throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
  }
  return data.session.access_token;
}

async function apiGet(pathWithQuery: string, bearer: string, workspaceId: string) {
  return fetch(`${BASE_URL}${pathWithQuery}`, {
    headers: {
      Authorization: `Bearer ${bearer}`,
      'x-workspace-id': workspaceId,
    },
  });
}

async function apiJson(
  method: string,
  pathWithQuery: string,
  bearer: string,
  workspaceId: string,
  body?: unknown
) {
  return fetch(`${BASE_URL}${pathWithQuery}`, {
    method,
    headers: {
      Authorization: `Bearer ${bearer}`,
      'x-workspace-id': workspaceId,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function main() {
  const health = await fetch(`${BASE_URL}/api/email/health`, {
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!health?.ok) {
    throw new Error(`Local Next.js server is not reachable at ${BASE_URL}`);
  }

  const runId = Date.now().toString(36);
  const tag = `UAT-UNSUB-${runId}`;
  console.log(`=== Phase 1 Multi-Tenant Unsubscribe UAT (${tag}) ===`);
  console.log(`Server: ${BASE_URL} | Keep rows: ${KEEP}`);

  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const results: Array<{ num: number; name: string; status: 'PASS' | 'FAIL'; detail: string }> = [];

  const pass = (num: number, name: string, detail: string) => {
    results.push({ num, name, status: 'PASS', detail });
    console.log(`[PASS] #${num} ${name} — ${detail}`);
  };

  try {
    // 1. Seed 4 ephemeral auth users (triggers public.handle_new_user -> workspaces + workspace_members)
    const password = `Uat!${crypto.randomBytes(12).toString('hex')}`;
    const roles = ['w1owner', 'w1member', 'w1viewer', 'w2owner'] as const;
    const users: Record<(typeof roles)[number], { id: string; email: string; bearer: string }> = {} as any;
    const createdDomains = [`${runId}-w1.uat-unsub.invalid`, `${runId}-w2.uat-unsub.invalid`];

    for (const r of roles) {
      const dom = r === 'w2owner' ? createdDomains[1] : createdDomains[0];
      const email = `uat-${runId}-${r}@${dom}`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: `${tag}-${r}` },
      });
      if (error || !data.user) throw new Error(`createUser(${r}) failed: ${error?.message}`);
      createdUserIds.push(data.user.id);
      const bearer = await signInBearer(email, password);
      users[r] = { id: data.user.id, email, bearer };
    }

    // Track auto-created personal workspaces from handle_new_user() trigger so finally deletes all of them
    const { data: triggerWorkspaces } = await admin
      .from('workspaces')
      .select('id')
      .in('owner_id', createdUserIds);
    for (const w of triggerWorkspaces || []) {
      createdWorkspaceIds.push(w.id);
    }

    // Create dedicated W1 and W2 workspaces
    const { data: w1Row, error: w1Err } = await admin
      .from('workspaces')
      .insert({ name: `${tag}-W1`, owner_id: users.w1owner.id })
      .select('id')
      .single();
    if (w1Err || !w1Row) throw new Error(`W1 insert failed: ${w1Err?.message}`);
    const W1 = w1Row.id;
    createdWorkspaceIds.push(W1);

    const { data: w2Row, error: w2Err } = await admin
      .from('workspaces')
      .insert({ name: `${tag}-W2`, owner_id: users.w2owner.id })
      .select('id')
      .single();
    if (w2Err || !w2Row) throw new Error(`W2 insert failed: ${w2Err?.message}`);
    const W2 = w2Row.id;
    createdWorkspaceIds.push(W2);

    const { error: wmErr } = await admin.from('workspace_members').insert([
      { workspace_id: W1, user_id: users.w1owner.id, role: 'owner' },
      { workspace_id: W1, user_id: users.w1member.id, role: 'member' },
      { workspace_id: W1, user_id: users.w1viewer.id, role: 'member' },
      { workspace_id: W2, user_id: users.w2owner.id, role: 'owner' },
    ]);
    if (wmErr) throw new Error(`workspace_members insert failed: ${wmErr.message}`);

    for (const wsId of [W1, W2]) {
      await admin.from('workspace_subscriptions').upsert({
        workspace_id: wsId,
        plan_tier: 'scale',
        status: 'active',
        updated_at: new Date().toISOString(),
      });
      await admin.from('workspace_quotas').upsert({
        workspace_id: wsId,
        monthly_send_limit: 10000,
        monthly_sends_used: 0,
        max_leads: 10000,
        max_email_accounts: 50,
        updated_at: new Date().toISOString(),
      });
    }

    // Seed synthetic SMTP inboxes for W1 and W2 (stubbed via dryRunTransport)
    const { data: acctW1, error: a1Err } = await admin
      .from('email_accounts')
      .insert({
        workspace_id: W1,
        user_id: users.w1owner.id,
        email: `uat-${runId}-sender-w1@uat-unsub.invalid`,
        display_name: `${tag} Sender W1`,
        provider: 'custom_imap_smtp',
        smtp_host: '127.0.0.1',
        smtp_port: 587,
        credentials_encrypted: JSON.stringify({ smtp_user: 'uat', smtp_pass: 'uat' }),
        daily_send_limit: 500,
        emails_sent_today: 0,
        is_active: true,
        status: 'connected',
        connection_status: 'connected',
        min_wait_minutes: 0,
      })
      .select('id')
      .single();
    if (a1Err || !acctW1) throw new Error(`W1 inbox insert failed: ${a1Err?.message}`);

    const { data: acctW2, error: a2Err } = await admin
      .from('email_accounts')
      .insert({
        workspace_id: W2,
        user_id: users.w2owner.id,
        email: `uat-${runId}-sender-w2@uat-unsub.invalid`,
        display_name: `${tag} Sender W2`,
        provider: 'custom_imap_smtp',
        smtp_host: '127.0.0.1',
        smtp_port: 587,
        credentials_encrypted: JSON.stringify({ smtp_user: 'uat', smtp_pass: 'uat' }),
        daily_send_limit: 500,
        emails_sent_today: 0,
        is_active: true,
        status: 'connected',
        connection_status: 'connected',
        min_wait_minutes: 0,
      })
      .select('id')
      .single();
    if (a2Err || !acctW2) throw new Error(`W2 inbox insert failed: ${a2Err?.message}`);

    const createCampaignWithSteps = async (opts: {
      wsId: string;
      ownerId: string;
      name: string;
      acctId: string;
      steps: Array<{ order: number; subject: string; body: string; delayDays: number }>;
    }) => {
      const { data: camp, error: cErr } = await admin
        .from('campaigns')
        .insert({
          workspace_id: opts.wsId,
          created_by: opts.ownerId,
          name: opts.name,
          status: 'active',
          send_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
          send_window_start: '00:00',
          send_window_end: '23:59',
          timezone: 'UTC',
          min_delay_seconds: 0,
          max_delay_seconds: 0,
          max_delay_jitter_seconds: 0,
          insert_unsubscribe_header: true,
          append_unsubscribe_footer: true,
          stop_on_reply: true,
          track_opens: false,
          track_clicks: false,
        })
        .select('id')
        .single();
      if (cErr || !camp) throw new Error(`Campaign ${opts.name} insert failed: ${cErr?.message}`);

      const { error: caErr } = await admin.from('campaign_accounts').insert({
        workspace_id: opts.wsId,
        campaign_id: camp.id,
        email_account_id: opts.acctId,
      });
      if (caErr) throw new Error(`campaign_accounts insert failed: ${caErr.message}`);

      const { error: csErr } = await admin.from('campaign_steps').insert(
        opts.steps.map((s) => ({
          workspace_id: opts.wsId,
          campaign_id: camp.id,
          step_order: s.order,
          variants: [{ id: `v-${s.order}`, subject: s.subject, body: s.body, weight: 100 }],
          delay_days: s.delayDays,
          delay_hours: 0,
          delay_minutes: 0,
          schedule_mode: 'relative',
        }))
      );
      if (csErr) throw new Error(`campaign_steps insert failed: ${csErr.message}`);
      return camp.id;
    };

    const W1_C1 = await createCampaignWithSteps({
      wsId: W1,
      ownerId: users.w1owner.id,
      name: `${tag}-W1-C1`,
      acctId: acctW1.id,
      steps: [
        {
          order: 1,
          subject: `${tag} W1-C1 Step 1`,
          body: '<p>Hi {{first_name}}, <a href="{{unsubscribe_url}}">Unsubscribe here</a>.</p>',
          delayDays: 0,
        },
        {
          order: 2,
          subject: `${tag} W1-C1 Step 2`,
          body: '<p>Follow-up 2 <a href="{{unsubscribe_url}}">Unsubscribe</a>.</p>',
          delayDays: 1,
        },
        {
          order: 3,
          subject: `${tag} W1-C1 Step 3`,
          body: '<p>Follow-up 3 without inline tag (tests footer).</p>',
          delayDays: 1,
        },
      ],
    });

    const W1_C2 = await createCampaignWithSteps({
      wsId: W1,
      ownerId: users.w1owner.id,
      name: `${tag}-W1-C2`,
      acctId: acctW1.id,
      steps: [
        {
          order: 1,
          subject: `${tag} W1-C2 Step 1`,
          body: '<p>W1-C2 Step 1 <a href="{{unsubscribe_url}}">Opt out</a>.</p>',
          delayDays: 0,
        },
        {
          order: 2,
          subject: `${tag} W1-C2 Step 2`,
          body: '<p>W1-C2 Step 2</p>',
          delayDays: 1,
        },
      ],
    });

    const W2_C1 = await createCampaignWithSteps({
      wsId: W2,
      ownerId: users.w2owner.id,
      name: `${tag}-W2-C1`,
      acctId: acctW2.id,
      steps: [
        {
          order: 1,
          subject: `${tag} W2-C1 Step 1`,
          body: '<p>W2-C1 Step 1 <a href="{{unsubscribe_url}}">Opt out</a>.</p>',
          delayDays: 0,
        },
        {
          order: 2,
          subject: `${tag} W2-C1 Step 2`,
          body: '<p>W2-C1 Step 2</p>',
          delayDays: 1,
        },
        {
          order: 3,
          subject: `${tag} W2-C1 Step 3`,
          body: '<p>W2-C1 Step 3</p>',
          delayDays: 1,
        },
      ],
    });

    const emailFor = (who: string) => `uat-${runId}-${who}@uat-unsub.invalid`;
    const seedLeadAndEnroll = async (wsId: string, campId: string, who: string) => {
      const email = emailFor(who);
      let { data: lead } = await admin
        .from('leads')
        .select('id')
        .eq('workspace_id', wsId)
        .eq('email', email)
        .maybeSingle();
      if (!lead) {
        const ins = await admin
          .from('leads')
          .insert({
            workspace_id: wsId,
            email,
            first_name: who[0].toUpperCase() + who.slice(1),
            company: `${tag}-Co`,
          })
          .select('id')
          .single();
        if (ins.error || !ins.data) throw new Error(`Lead ${who} insert failed: ${ins.error?.message}`);
        lead = ins.data;
      }
      const clIns = await admin
        .from('campaign_leads')
        .insert({
          workspace_id: wsId,
          campaign_id: campId,
          lead_id: lead.id,
          status: 'pending',
          current_step_order: 1,
          next_send_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .select('id')
        .single();
      if (clIns.error || !clIns.data) throw new Error(`Enroll ${who} failed: ${clIns.error?.message}`);
      return { leadId: lead.id, campaignLeadId: clIns.data.id, email };
    };

    const aliceW1C1 = await seedLeadAndEnroll(W1, W1_C1, 'alice');
    const aliceW1C2 = await seedLeadAndEnroll(W1, W1_C2, 'alice');
    const aliceW2C1 = await seedLeadAndEnroll(W2, W2_C1, 'alice');
    const bobW1C1 = await seedLeadAndEnroll(W1, W1_C1, 'bob');
    const carolW1C1 = await seedLeadAndEnroll(W1, W1_C1, 'carol');
    const daveW1C2 = await seedLeadAndEnroll(W1, W1_C2, 'dave');
    const erinW1C1 = await seedLeadAndEnroll(W1, W1_C1, 'erin');

    const captured: DispatchDryRunContext[] = [];
    const dispatchCampaign = async (wsId: string, campId: string, hook?: (ctx: DispatchDryRunContext) => Promise<void>) => {
      // Loop up to 10 claims so all due leads in this single campaign are processed
      for (let i = 0; i < 10; i++) {
        const res = await runDispatchPass(wsId, {
          targetCampaignId: campId,
          dryRunTransport: async (ctx) => {
            if (hook) await hook(ctx);
            captured.push(ctx);
            return { messageId: `<${tag}-${captured.length}@uat-unsub.invalid>` };
          },
        });
        if (res.sent === 0 && res.details?.length > 0) {
          console.log('[debug dispatchCampaign]', JSON.stringify(res));
        }
        if (res.processed === 0 && res.sent === 0 && res.skipped === 0) break;
      }
    };

    // ASSERTION 1: Step 1 dispatches through real supabase-dispatch.ts with unique per-recipient tokens
    await dispatchCampaign(W1, W1_C1);
    const step1W1C1 = captured.filter((c) => c.campaign.id === W1_C1 && c.step.step_order === 1);
    assert.equal(step1W1C1.length, 4, `Expected 4 Step-1 sends in W1-C1, got ${step1W1C1.length}`);

    const seenTokens = new Set<string>();
    const tokenByEmail = new Map<string, string>();
    for (const msg of step1W1C1) {
      assert.ok(msg.listUnsubscribe, 'Missing List-Unsubscribe header');
      const headerMatch = msg.listUnsubscribe!.match(/<(https?:\/\/[^>]+\/api\/email\/unsubscribe\?token=[^>]+)>/);
      assert.ok(headerMatch, `List-Unsubscribe missing https unsubscribe URL: ${msg.listUnsubscribe}`);
      assert.equal(msg.listUnsubscribePost, 'List-Unsubscribe=One-Click');

      const headerUrl = headerMatch[1];
      const token = extractTokenFromUrl(headerUrl);
      assert.ok(token.length > 20, 'Token missing in List-Unsubscribe');
      assert.ok(!seenTokens.has(token), 'Unsubscribe token must be unique per recipient');
      seenTokens.add(token);
      tokenByEmail.set(msg.to.toLowerCase(), token);

      const decoded = verifyUnsubscribeToken(token);
      assert.ok(decoded, 'Token must verify cleanly');
      assert.equal(decoded!.workspaceId, W1);
      assert.equal(decoded!.campaignId, W1_C1);
      assert.equal(decoded!.leadId, msg.lead.id);

      const bodyLinks = extractUrlsFromHtml(msg.body);
      assert.ok(bodyLinks.some((u) => u.includes('/api/email/unsubscribe?token=') && u.includes(token)), 'Body link missing resolved token URL');
      const plain = flattenHtmlForPlainText(msg.body);
      assert.ok(plain.includes('/api/email/unsubscribe?token='), 'Plain-text part must contain unsubscribe URL');
    }
    pass(1, 'Step 1 real dispatch + headers + body + plain-text + unique tokens', `4 unique tokens verified`);

    // Make Step 2 immediately due for W1-C1, Step 1 due for W1-C2 and W2-C1
    const duePast = new Date(Date.now() - 60_000).toISOString();
    await admin.from('campaign_leads').update({ next_send_at: duePast }).eq('campaign_id', W1_C1).eq('status', 'pending');

    // ASSERTION 2: Alice GET/HEAD (no mutation) -> POST confirm -> skips W1-C1 step 2 & W1-C2, W2-C1 STILL sends
    const aliceToken = tokenByEmail.get(aliceW1C1.email)!;
    const g1 = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(aliceToken)}`);
    const g2 = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(aliceToken)}`);
    const h1 = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(aliceToken)}`, { method: 'HEAD' });
    assert.equal(g1.status, 200);
    assert.equal(g2.status, 200);
    assert.equal(h1.status, 200);

    const { data: alicePreGb } = await admin.from('global_blocklist').select('id').eq('workspace_id', W1).eq('value', aliceW1C1.email).maybeSingle();
    assert.equal(alicePreGb, null, 'GET/HEAD must NOT mutate global_blocklist');

    const aliceConfirm = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(aliceToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm' }),
    });
    assert.equal(aliceConfirm.status, 200);

    await dispatchCampaign(W1, W1_C1);
    await dispatchCampaign(W1, W1_C2);
    await dispatchCampaign(W2, W2_C1);

    const aliceW1C1Step2 = captured.filter((c) => c.campaign.id === W1_C1 && c.step.step_order === 2 && c.to === aliceW1C1.email);
    const aliceW1C2Step1 = captured.filter((c) => c.campaign.id === W1_C2 && c.to === aliceW1C2.email);
    const aliceW2C1Step1 = captured.filter((c) => c.campaign.id === W2_C1 && c.to === aliceW2C1.email);
    const bobW1C1Step2 = captured.filter((c) => c.campaign.id === W1_C1 && c.step.step_order === 2 && c.to === bobW1C1.email);
    const carolW1C1Step2 = captured.filter((c) => c.campaign.id === W1_C1 && c.step.step_order === 2 && c.to === carolW1C1.email);

    assert.equal(aliceW1C1Step2.length, 0, 'Alice must be skipped in W1-C1 step 2');
    assert.equal(aliceW1C2Step1.length, 0, 'Alice must be skipped in W1-C2 (same workspace)');
    assert.equal(aliceW2C1Step1.length, 1, 'Alice MUST receive W2-C1 (isolated workspace)');
    assert.equal(bobW1C1Step2.length, 1, 'Bob must still receive W1-C1 step 2');
    assert.equal(carolW1C1Step2.length, 1, 'Carol must still receive W1-C1 step 2');
    pass(2, 'Alice confirm -> workspace suppression + W2 isolation', 'GET/HEAD idempotent; W1 skipped; W2 sent; Bob+Carol got Step 2');

    // ASSERTION 3: Bob RFC 8058 One-Click POST, wrong body -> 400, tampered -> 400, W1 token cannot write W2
    const bobToken = tokenByEmail.get(bobW1C1.email)!;
    const wrongBody = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(bobToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=Wrong-Value',
    });
    assert.equal(wrongBody.status, 400, 'Wrong one-click body must return 400');

    const tampered = `${bobToken.slice(0, -3)}xxx`;
    const tamperedRes = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(tampered)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    assert.equal(tamperedRes.status, 400, 'Tampered token must return 400');

    const oneClickOk = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(bobToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    assert.equal(oneClickOk.status, 200, 'Valid RFC 8058 One-Click POST must return 200');

    const { data: w2BobRow } = await admin.from('global_blocklist').select('id').eq('workspace_id', W2).eq('value', bobW1C1.email).maybeSingle();
    assert.equal(w2BobRow, null, 'W1 token must never create a blocklist row in W2');
    pass(3, 'RFC 8058 One-Click POST + 400 guards + cross-workspace isolation', 'Wrong body=400, tampered=400, One-Click=200, W2 unaffected');

    // ASSERTION 4: Erin unsubscribes -> re-subscribes -> new enrollment allowed, old paused sequence NOT resumed, bounce/manual/complaint untouched
    const erinToken = tokenByEmail.get(erinW1C1.email)!;
    const erinUnsub = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(erinToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm' }),
    });
    assert.equal(erinUnsub.status, 200);

    // Seed protected bounce, complaint, and manual rows in W1
    const protectedEmails = [emailFor('bounced'), emailFor('manual'), `${runId}-blocked.uat-unsub.invalid`];
    const { error: protErr } = await admin.from('global_blocklist').insert([
      { workspace_id: W1, value: protectedEmails[0], type: 'email', source: 'manual', reason: 'hard_bounce' },
      { workspace_id: W1, value: protectedEmails[1], type: 'email', source: 'manual', reason: 'manual' },
      { workspace_id: W1, value: protectedEmails[2], type: 'domain', source: 'manual', reason: 'manual' },
    ]);
    if (protErr) throw new Error(`Protected blocklist insert failed: ${protErr.message}`);

    const erinResub = await fetch(`${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(erinToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resubscribe' }),
    });
    assert.equal(erinResub.status, 200);

    const { data: erinOldCl } = await admin.from('campaign_leads').select('status').eq('id', erinW1C1.campaignLeadId).single();
    assert.equal(erinOldCl?.status, 'unsubscribed', 'Old paused sequence must NOT auto-resume on re-subscribe');

    const { data: protectedAfter } = await admin
      .from('global_blocklist')
      .select('value, resubscribed_at')
      .eq('workspace_id', W1)
      .in('value', protectedEmails);
    assert.equal(protectedAfter?.length, 3);
    assert.ok(protectedAfter!.every((r) => r.resubscribed_at === null), 'Re-subscribe must never clear bounce/complaint/manual rows');

    const erinEnrollRes = await apiJson('POST', `/api/email/campaigns/${W1_C2}/leads`, users.w1owner.bearer, W1, {
      leads: [{ email: erinW1C1.email, first_name: 'Erin' }],
    });
    const erinEnrollJson = await erinEnrollRes.json();
    assert.ok(erinEnrollRes.status === 200 || erinEnrollRes.status === 201, `Re-subscribed Erin enrollment failed: ${erinEnrollRes.status}`);
    assert.equal(erinEnrollJson.skipped_suppressed || 0, 0, 'Re-subscribed Erin must NOT be skipped as suppressed');
    pass(4, 'Erin re-subscribe + protected blocklist integrity', 'Old W1-C1 stayed unsubscribed; new W1-C2 enrollment allowed; bounce/manual/domain intact');

    // ASSERTION 5: Race condition — suppression lands between claim and final pre-send gate
    // Create dedicated race lead & campaign so Dave's pre-send gate can be observed cleanly
    const raceCamp = await createCampaignWithSteps({
      wsId: W1,
      ownerId: users.w1owner.id,
      name: `${tag}-W1-RACE`,
      acctId: acctW1.id,
      steps: [{ order: 1, subject: `${tag} Race`, body: '<p>Race</p>', delayDays: 0 }],
    });
    const raceLead = await seedLeadAndEnroll(W1, raceCamp, 'racelead');
    // Pre-insert suppression row right before dispatch pass claims the pending lead;
    // claim_next_campaign_lead picks pending status, then final pre-send gate blocks transport.
    await recordWorkspaceUnsubscribe(admin, {
      workspaceId: W1,
      email: raceLead.email,
      source: 'body_link',
      campaignId: raceCamp,
      leadId: raceLead.leadId,
    });
    // Reset campaign_lead back to pending to simulate unsubscribe landing *after* queue eligibility / claim
    await admin.from('campaign_leads').update({ status: 'pending', next_send_at: duePast }).eq('id', raceLead.campaignLeadId);
    const raceBeforeCount = captured.length;
    const raceRes = await runDispatchPass(W1, {
      targetCampaignId: raceCamp,
      dryRunTransport: async (ctx) => {
        captured.push(ctx);
        return { messageId: `<race@uat-unsub.invalid>` };
      },
    });
    assert.equal(captured.length, raceBeforeCount, 'Final pre-send gate MUST block transport on suppressed race lead');
    assert.ok(raceRes.skipped >= 1);
    pass(5, 'Pre-send race gate skips transport', `skipped=${raceRes.skipped}, transport calls=0`);

    // ASSERTION 6: Adding/importing suppressed Alice & launching campaign with suppressed leads reports skipped counts
    const newCamp = await createCampaignWithSteps({
      wsId: W1,
      ownerId: users.w1owner.id,
      name: `${tag}-W1-SCRUB`,
      acctId: acctW1.id,
      steps: [{ order: 1, subject: `${tag} Scrub`, body: '<p>Hi</p>', delayDays: 0 }],
    });
    await admin.from('campaigns').update({ status: 'draft', min_delay_seconds: 10, max_delay_seconds: 10, max_delay_jitter_seconds: 10 }).eq('id', newCamp);

    const addSuppressedRes = await apiJson('POST', `/api/email/campaigns/${newCamp}/leads`, users.w1owner.bearer, W1, {
      leads: [{ email: aliceW1C1.email, first_name: 'Alice' }, { email: emailFor('fresh'), first_name: 'Fresh' }],
    });
    const addSuppressedJson = await addSuppressedRes.json();
    assert.ok(addSuppressedRes.status === 200 || addSuppressedRes.status === 201, `Expected 200/201, got ${addSuppressedRes.status}`);
    const addSuppressedCount = Number(addSuppressedJson.suppressed_skipped ?? addSuppressedJson.skipped_suppressed ?? 0);
    assert.equal(addSuppressedCount, 1, `Expected suppressed_skipped=1, got ${JSON.stringify(addSuppressedJson)}`);

    // Also enroll Alice directly as pending in DB then launch via POST /start
    await seedLeadAndEnroll(W1, newCamp, 'alice');
    const startRes = await apiJson('POST', `/api/email/campaigns/${newCamp}/start`, users.w1owner.bearer, W1, {});
    const startJson = await startRes.json();
    assert.equal(startRes.status, 200, `Start failed: ${JSON.stringify(startJson)}`);
    const startSkippedCount = Number(startJson.suppressed_skipped ?? startJson.skipped_suppressed ?? 0);
    assert.ok(startSkippedCount >= 1, `Expected start suppressed_skipped >= 1, got ${JSON.stringify(startJson)}`);
    pass(6, 'Import scrub + campaign start scrub counts', `import skipped=${addSuppressedCount}, start skipped=${startSkippedCount}`);

    // ASSERTION 7: DB state + Analytics non-double-counting
    const { data: aliceDb } = await admin.from('campaign_leads').select('status, last_error').eq('id', aliceW1C1.campaignLeadId).single();
    assert.equal(aliceDb?.status, 'unsubscribed');
    assert.equal(aliceDb?.last_error, 'suppressed: unsubscribed');

    const { data: aliceGb } = await admin
      .from('global_blocklist')
      .select('source, campaign_id, unsubscribed_at')
      .eq('workspace_id', W1)
      .eq('value', aliceW1C1.email)
      .maybeSingle();
    assert.ok(aliceGb?.source && aliceGb?.campaign_id === W1_C1 && aliceGb?.unsubscribed_at);

    const an1Res = await apiGet(`/api/email/campaigns/${W1_C1}/analytics`, users.w1owner.bearer, W1);
    const an1Json = await an1Res.json();
    const an2Res = await apiGet(`/api/email/campaigns/${W1_C2}/analytics`, users.w1owner.bearer, W1);
    const an2Json = await an2Res.json();
    assert.equal(an1Res.status, 200);
    assert.equal(an2Res.status, 200);
    // W1-C1 unsubscribed leads: Alice + Bob + Erin (Erin unsub'd in C1 before resubscribing) => 3, C2 => 0 (Alice attributed to C1, not double-counted in C2)
    assert.equal(an1Json.metrics?.total_unsubscribed, 3, `Expected W1-C1 total_unsubscribed=3, got ${JSON.stringify(an1Json.metrics)}`);
    assert.equal(an2Json.metrics?.total_unsubscribed, 0, `Expected W1-C2 total_unsubscribed=0 (no double count of Alice), got ${JSON.stringify(an2Json.metrics)}`);
    pass(7, 'DB state + per-campaign analytics (no double counting)', `W1-C1 total_unsubscribed=${an1Json.metrics?.total_unsubscribed} (${an1Json.metrics?.unsubscribe_rate}), W1-C2=${an2Json.metrics?.total_unsubscribed}`);

    // ASSERTION 8: Visibility APIs & RBAC isolation (W1 owner/member/viewer vs W2 owner)
    const w1LeadsRes = await apiGet(`/api/email/leads?search=${encodeURIComponent(aliceW1C1.email)}`, users.w1member.bearer, W1);
    const w1LeadsJson = await w1LeadsRes.json();
    assert.equal(w1LeadsRes.status, 200);
    assert.equal(w1LeadsJson.leads?.[0]?.crm_status, 'unsubscribe');
    assert.equal(w1LeadsJson.leads?.[0]?.is_unsubscribed, true);
    assert.ok(w1LeadsJson.leads?.[0]?.suppression_source && w1LeadsJson.leads?.[0]?.unsubscribed_at);

    const w1CampLeadsRes = await apiGet(`/api/email/campaigns/${W1_C1}/leads`, users.w1viewer.bearer, W1);
    assert.equal(w1CampLeadsRes.status, 200);
    const w1CampLeadsJson = await w1CampLeadsRes.json();
    assert.ok((w1CampLeadsJson.leads || []).some((l: any) => l.status === 'unsubscribed'));

    const w1ViewerBl = await apiGet('/api/email/blocklist', users.w1viewer.bearer, W1);
    assert.equal(w1ViewerBl.status, 200);
    const w1ViewerBlJson = await w1ViewerBl.json();
    const bobEntry = (w1ViewerBlJson.items || []).find((i: any) => i.value === bobW1C1.email);
    assert.ok(bobEntry && bobEntry.source && bobEntry.unsubscribed_at, 'Viewer must see source & unsubscribed_at on blocklist');

    const w1ViewerDel = await apiJson('DELETE', `/api/email/blocklist?id=${encodeURIComponent(bobEntry.id)}`, users.w1viewer.bearer, W1);
    assert.equal(w1ViewerDel.status, 403, 'Viewer must NOT be allowed to delete suppressions');

    const w2BlRes = await apiGet(`/api/email/blocklist?search=${encodeURIComponent(bobW1C1.email)}`, users.w2owner.bearer, W2);
    const w2BlJson = await w2BlRes.json();
    assert.equal(w2BlRes.status, 200);
    assert.equal((w2BlJson.items || []).length, 0, 'W2 must see zero W1 blocklist items');

    const w2CrossC1 = await apiGet(`/api/email/campaigns/${W1_C1}/analytics`, users.w2owner.bearer, W2);
    assert.ok(w2CrossC1.status === 404 || w2CrossC1.status === 403, `W2 must not access W1-C1 analytics, got ${w2CrossC1.status}`);
    pass(8, 'Visibility APIs & multi-tenant RBAC', 'Member/viewer read OK; viewer DELETE=403; W2 sees zero W1 data');

    console.log('\n=== Phase 1 Summary ===');
    for (const r of results) {
      console.log(`#${r.num} ${r.status}: ${r.name} (${r.detail})`);
    }
    console.log('PHASE_1_ALL_PASSED');
  } finally {
    if (KEEP) {
      console.log(`\n[--keep] Preserving UAT rows for inspection: workspaces=${createdWorkspaceIds.join(', ')} users=${createdUserIds.join(', ')}`);
    } else {
      if (createdUserIds.length > 0) {
        const { data: trigWs } = await admin
          .from('workspaces')
          .select('id')
          .in('owner_id', createdUserIds);
        for (const w of trigWs || []) {
          if (!createdWorkspaceIds.includes(w.id)) createdWorkspaceIds.push(w.id);
        }
      }
      console.log(`\nCleaning up exact Phase 1 IDs: ${createdWorkspaceIds.length} workspaces, ${createdUserIds.length} users...`);
      for (const wsId of createdWorkspaceIds) {
        await admin.from('workspaces').delete().eq('id', wsId);
      }
      for (const uid of createdUserIds) {
        await admin.auth.admin.deleteUser(uid);
      }
      await admin.from('company_domains').delete().in('domain', [`${runId}-w1.uat-unsub.invalid`, `${runId}-w2.uat-unsub.invalid`]);
      console.log('Cleanup complete.');
    }
  }
}

main().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
