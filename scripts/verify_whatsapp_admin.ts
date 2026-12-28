/**
 * WhatsApp support tools in the developer portal: diagnose, attention, trace a lead and safe fixes.
 * Run: npx tsx scripts/verify_whatsapp_admin.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import { diagnoseWhatsApp } from '../lib/whatsapp/admin/diagnose';
import { getWhatsAppAttention } from '../lib/whatsapp/admin/attention';
import { normalizeTracePhone, traceWhatsAppLead } from '../lib/whatsapp/admin/lead-trace';
import { isWhatsAppFixAction, runWhatsAppFix } from '../lib/whatsapp/admin/fixes';

const WS = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const now = new Date('2026-12-16T12:00:00Z'); // a Wednesday, 17:30 in India
const H = 3600_000;
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const PHONE = '+919800000001';

function seed() {
  const campaign = { timezone: 'Asia/Kolkata', send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '09:00', send_window_end: '21:00', whatsapp_connection_id: null };
  return {
    workspaces: [{ id: WS, name: 'Acme' }, { id: OTHER, name: 'Other' }],
    whatsapp_connections: [
      { id: 'n-ok', workspace_id: WS, status: 'active', display_phone_number: '+91 90000 00000', quality_rating: 'RED', last_error: 'Could not check', payment: { has_payment_method: false }, is_default: true, access_token_encrypted: 'enc:secret' },
      { id: 'n-dead', workspace_id: WS, status: 'expired', display_phone_number: '+91 90000 00001', last_error: 'login expired' },
      { id: 'n-other', workspace_id: OTHER, status: 'expired', display_phone_number: '+1 555', last_error: 'other' },
    ],
    campaigns: [
      { id: 'c-live', workspace_id: WS, name: 'Live', status: 'active', channel: 'whatsapp', ...campaign },
      { id: 'c-pinned', workspace_id: WS, name: 'Pinned', status: 'active', channel: 'whatsapp', ...campaign, whatsapp_connection_id: 'n-dead' },
      { id: 'c-email', workspace_id: WS, name: 'Email one', status: 'active', channel: 'email', ...campaign },
    ],
    campaign_steps: [
      { campaign_id: 'c-live', step_order: 1, whatsapp_template: 'hello', whatsapp_language: 'en' },
      { campaign_id: 'c-pinned', step_order: 1, whatsapp_template: 'promo', whatsapp_language: 'en' },
    ],
    whatsapp_templates: [
      { workspace_id: WS, name: 'hello', language: 'en', status: 'APPROVED' },
      { workspace_id: WS, name: 'promo', language: 'en', status: 'REJECTED', rejected_reason: 'PROMOTIONAL' },
    ],
    leads: [{ id: 'L1', workspace_id: WS, phone_e164: PHONE }, { id: 'L9', workspace_id: OTHER, phone_e164: PHONE }],
    campaign_leads: [
      { id: 'e-late', workspace_id: WS, campaign_id: 'c-live', lead_id: 'L1', status: 'pending', current_step_order: 1, next_send_at: ago(3 * H), created_at: ago(30 * H), updated_at: ago(3 * H) },
      { id: 'e-failed', workspace_id: WS, campaign_id: 'c-pinned', lead_id: 'L2', status: 'failed', current_step_order: 2, failure_code: 131049, failure_category: 'marketing_limit', last_error: 'held', updated_at: ago(2 * H) },
      { id: 'e-optout', workspace_id: WS, campaign_id: 'c-pinned', lead_id: 'L3', status: 'failed', current_step_order: 1, failure_code: 131050, failure_category: 'marketing_opt_out', updated_at: ago(2 * H) },
      { id: 'e-mail', workspace_id: WS, campaign_id: 'c-email', lead_id: 'L1', status: 'pending', current_step_order: 1, next_send_at: ago(3 * H), created_at: ago(30 * H), updated_at: ago(3 * H) },
    ],
    channel_messages: [
      { id: 'm1', workspace_id: WS, channel: 'whatsapp', contact: PHONE, lead_id: 'L1', campaign_lead_id: 'e-late', direction: 'inbound', status: 'received', body: 'PRIVATE WORDS', created_at: ago(5 * H) },
      { id: 'm2', workspace_id: OTHER, channel: 'whatsapp', contact: PHONE, lead_id: 'L9', direction: 'inbound', status: 'received', created_at: ago(5 * H) },
    ],
    contact_holds: [],
    whatsapp_ai_drafts: [{ id: 'd1', workspace_id: WS, status: 'pending', created_at: ago(30 * H) }],
    workspace_billing_profiles: [{ workspace_id: WS, credit_balance_paise: 500000 }],
  };
}

async function main() {
  const ops = createFakeSupabase({ worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: ago(60_000) }] });

  // diagnose
  const d = await diagnoseWhatsApp(createFakeSupabase(seed()), ops, WS, now);
  assert.deepEqual(d.checksFailed, [], d.checksFailed.join(' | '));
  const ids = d.findings.map((f) => f.id);
  for (const want of [
    'number.reconnect.n-dead', 'number.error.n-ok', 'number.quality.n-ok', 'number.payment.n-ok',
    'campaign.no_number.c-pinned', 'campaign.overdue.c-live', 'template.blocked.c-pinned.1',
    'leads.failed.marketing_limit', 'leads.failed.marketing_opt_out', 'replies.backlog',
  ]) assert.ok(ids.includes(want), `missing ${want}; got ${ids.join(', ')}`);
  assert.ok(!ids.includes('engine.stale') && !ids.includes('template.blocked.c-live.1') && !ids.includes('campaign.no_number.c-live'));
  assert.ok(!ids.some((i) => i.includes('n-other') || i.includes('c-email')), 'no other workspace or email campaign');
  assert.ok(!JSON.stringify(d).includes('enc:secret'), 'no token in the result');
  assert.equal(d.findings[0].severity, 'critical');
  for (const f of d.findings) for (const fx of f.fixes) assert.ok(isWhatsAppFixAction(fx.action), 'only allow-listed fixes');

  // attention
  const a = await getWhatsAppAttention(createFakeSupabase(seed()), ops, now);
  assert.deepEqual(a.checksFailed, [], a.checksFailed.join(' | '));
  assert.equal(a.engine.stale, false);
  const acme = a.workspaces.find((w) => w.workspaceId === WS)!;
  const kinds = acme.issues.map((i) => String(i.kind));
  for (const want of ['number_reconnect', 'campaign_no_number', 'number_error', 'number_quality', 'leads_overdue', 'leads_failed', 'replies_waiting']) {
    assert.ok(kinds.includes(want), `attention missing ${want}: ${kinds.join(', ')}`);
  }
  assert.equal(acme.issues.find((i) => String(i.kind) === 'leads_overdue')!.count, 1, 'email leads are not counted');
  assert.equal(a.workspaces.find((w) => w.workspaceId === OTHER)!.issues.length, 1);

  // trace
  assert.equal(normalizeTracePhone('98000 00001'), PHONE);
  assert.equal(normalizeTracePhone('nope'), null);
  let asked = 0;
  const t = await traceWhatsAppLead(createFakeSupabase(seed()), ops, WS, '9800000001', {
    now,
    mayMessage: async () => { asked++; return { ok: true }; },
  });
  assert.deepEqual(t.checksFailed, [], t.checksFailed.join(' | '));
  assert.ok(t.leadFound);
  assert.equal(t.enrollments.length, 1, 'only WhatsApp campaigns');
  assert.equal(t.enrollments[0].headline, 'Due now, should go on a coming run');
  assert.equal(t.enrollments[0].inboxEmail, '+91 90000 00000');
  assert.equal(asked, 1);
  assert.ok(!JSON.stringify(t).includes('PRIVATE WORDS'), 'message text is not returned');
  const blocked = await traceWhatsAppLead(createFakeSupabase(seed()), ops, WS, PHONE, {
    now,
    mayMessage: async () => ({ ok: false, reason: 'opted_out', message: 'They opted out.' }),
  });
  assert.equal(blocked.enrollments[0].state, 'blocked');
  const none = await traceWhatsAppLead(createFakeSupabase(seed()), ops, WS, '+14155550100', { now });
  assert.equal(none.leadFound, false);

  // fixes
  const db = createFakeSupabase(seed());
  const retried = await runWhatsAppFix(db, WS, 'lead.requeue', 'e-failed', now);
  assert.equal(retried.after!.status, 'sent', 'a later step keeps its place');
  assert.equal(retried.after!.failure_category, null);
  await assert.rejects(runWhatsAppFix(db, WS, 'lead.requeue', 'e-optout', now), (e: any) => e.code === 'WONT_DELIVER');
  await assert.rejects(runWhatsAppFix(db, WS, 'lead.requeue', 'e-mail', now), (e: any) => e.code === 'NOT_WHATSAPP');
  await assert.rejects(runWhatsAppFix(db, WS, 'campaign.pause', 'c-email', now), (e: any) => e.code === 'NOT_WHATSAPP');
  await assert.rejects(runWhatsAppFix(db, OTHER, 'campaign.pause', 'c-live', now), (e: any) => e.status === 404);
  await assert.rejects(runWhatsAppFix(db, WS, 'number.clear_error', 'n-dead', now), (e: any) => e.code === 'NEEDS_RECONNECT');
  await assert.rejects(runWhatsAppFix(db, WS, 'inbox.pause' as any, 'n-ok', now), (e: any) => e.code === 'UNKNOWN_FIX');
  assert.equal((await runWhatsAppFix(db, WS, 'number.clear_error', 'n-ok', now)).after!.last_error, null);
  assert.equal((await runWhatsAppFix(db, WS, 'campaign.pause', 'c-live', now)).after!.status, 'paused');

  console.log('ALL_WHATSAPP_ADMIN_TESTS_PASS');
}

main().catch((e) => { console.error(e); process.exit(1); });
