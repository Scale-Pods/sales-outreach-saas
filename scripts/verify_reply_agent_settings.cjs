/**
 * Reply Agent writing settings (tone, length, guidance) and "reply on business days only".
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_reply_agent_settings.cjs
 */
require('tsx/cjs');
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-key-not-real';
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
const sent = [];
class FakeConflict extends Error {}
mock('lib/email/supabase-unibox.ts', {
  sendUniboxReply: async (p) => { sent.push(p); return { success: true }; },
  ThreadConflictError: FakeConflict,
  ThreadNotFoundError: class extends Error {},
});
const llmCalls = [];
mock('lib/email/ai-budget.ts', {
  emailLlmFetch: () => async (_url, init) => {
    const body = JSON.parse(init.body);
    llmCalls.push(body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        choices: [{ message: { content: JSON.stringify({ reply_body: 'Hi Sam,\n\nHappy to help.\n\nAlex', needs_human_handoff: false, handoff_reason: '' }) } }],
      }),
      text: async () => '',
    };
  },
});

const S = require(path.join(root, 'lib/email/reply-agent-settings.ts'));
const { dispatchDueScheduledAutopilotReplies, executeReplyAgentForInbound } = require(path.join(root, 'lib/email/reply-agent-engine.ts'));

// Freeze the clock for engine checks.
const RealDate = Date;
function freeze(iso) {
  const fixed = RealDate.parse(iso);
  global.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [fixed])); }
    static now() { return fixed; }
  };
}
function unfreeze() { global.Date = RealDate; }

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const AGENT_ID = 'cccccccc-3333-4333-8333-333333333333';
const CAMPAIGN = 'dddddddd-4444-4444-8444-444444444444';
const baseAgent = {
  id: AGENT_ID, workspace_id: W, name: 'Reply Agent', agent_type: 'reply_agent', status: 'active', mode: 'autopilot',
  campaign_scope: 'all', campaign_ids: [], skip_ooo: true, skip_auto_replies: true, skip_not_interested: true,
  max_auto_replies_per_lead: 5, reply_delay_minutes: 0, calendar_link: null, tone_instructions: null, custom_constraints: null,
  escalation_email: null, escalation_triggers: [], max_reply_age_hours: 24, signature: 'Alex', low_info_replies: 'review',
  audience: 'lead_base', reply_only_in_our_threads: false, excluded_domains: [], skip_crm_statuses: [], daily_ai_run_cap: 200,
};
const triage = {
  crm_intent: 'question', confidence: 0.95, probabilities: {}, is_auto_reply_prob: 0, needs_escalation_prob: 0,
  urgency_score: 0.2, classifier_model: 'heuristic', input_tokens: 0, detected_intent: 'question', confidence_score: 0.95,
  is_unsubscribe_intent: false, reasoning: 'test',
};

async function runEngine(agent, { now, receivedAt, campaignTz = 'Asia/Kolkata' } = {}) {
  freeze(now);
  try {
    db = createFakeSupabase({
      workspace_agents: [agent], ai_agent_runs: [], ai_reply_drafts: [], agent_knowledge_files: [],
      messages: [{ id: 'm1', workspace_id: W, thread_key: 'k', direction: 'inbound', from_email: 'sam@prospect.com', body_text: 'What does it cost for a team of 5?', received_at: receivedAt, created_at: receivedAt }],
      workspaces: [{ id: W, name: 'Acme' }], leads: [{ id: 'l1', workspace_id: W, email: 'sam@prospect.com', first_name: 'Sam' }],
      email_accounts: [], campaigns: [{ id: CAMPAIGN, workspace_id: W, timezone: campaignTz }], campaign_leads: [], global_blocklist: [],
    });
    sent.length = 0; llmCalls.length = 0;
    const res = await executeReplyAgentForInbound({
      workspaceId: W, campaignId: CAMPAIGN, campaignLeadId: null, leadId: 'l1', prospectEmail: 'sam@prospect.com',
      prospectName: 'Sam', threadKey: 'k', messageKey: 'm1', subject: 'Re: hello', inboundBody: 'What does it cost for a team of 5?',
      triage, overrideAgent: agent, inboundReceivedAt: receivedAt, threadHasWorkspaceOutbound: true,
      leadBaseRecord: { id: 'l1', email: 'sam@prospect.com' },
    });
    return { res, drafts: db.tables.ai_reply_drafts, runs: db.tables.ai_agent_runs };
  } finally {
    unfreeze();
  }
}

(async () => {
  // ---- Pure helpers ---------------------------------------------------------
  await t('default settings say what the old prompt said', () => {
    const p = S.buildWritingSettingsPrompt({});
    assert.ok(p.includes('Tone: Professional'), p);
    assert.ok(p.includes('Length: Concise. 2 to 4 sentences'), p);
    assert.ok(p.includes('Never invent pricing'), p);
    assert.ok(p.includes('ask one short clarifying question'), p);
  });
  await t('chosen tone, length and guidance reach the prompt, capped at 2000 characters', () => {
    const p = S.buildWritingSettingsPrompt({
      tone_preset: 'humorous', reply_length: 'thorough', tone_instructions: 'Use first names.',
      clarification_guidance: 'Ask for team size first.', handover_guidance: 'x'.repeat(5000), custom_constraints: 'Never promise dates.',
    });
    assert.ok(p.includes('Tone: Humorous') && p.includes('Length: Thorough'));
    assert.ok(p.includes('Style guidance: Use first names.'));
    assert.ok(p.includes('When to ask a clarifying question: Ask for team size first.'));
    assert.ok(p.includes('Other rules: Never promise dates.'));
    const handoverLine = p.split('\n').find((l) => l.startsWith('- When to hand over'));
    assert.strictEqual(handoverLine.length, '- When to hand over to a person: '.length + 2000);
    assert.strictEqual(S.replyLengthMaxTokens('thorough'), 1100);
    assert.strictEqual(S.replyLengthMaxTokens('nonsense'), 600);
  });
  await t('the settings check refuses unknown values and long text, and keeps only sent keys', () => {
    assert.deepStrictEqual(S.parseReplyAgentSettingsPatch({}), { ok: true, value: {} });
    assert.strictEqual(S.parseReplyAgentSettingsPatch({ tone_preset: 'angry' }).ok, false);
    assert.strictEqual(S.parseReplyAgentSettingsPatch({ reply_length: 'epic' }).ok, false);
    assert.strictEqual(S.parseReplyAgentSettingsPatch({ handover_guidance: 'x'.repeat(2001) }).ok, false);
    assert.strictEqual(S.parseReplyAgentSettingsPatch({ clarification_guidance: 42 }).ok, false);
    assert.strictEqual(S.parseReplyAgentSettingsPatch({ business_days_only: 'yes' }).ok, false);
    assert.strictEqual(S.parseReplyAgentSettingsPatch({ business_timezone: 'Mars/Olympus' }).ok, false);
    const good = S.parseReplyAgentSettingsPatch({
      tone_preset: 'friendly', reply_length: 'standard', clarification_guidance: '  ', handover_guidance: ' Contracts ',
      business_days_only: true, business_timezone: 'Asia/Kolkata',
    });
    assert.deepStrictEqual(good.value, {
      tone_preset: 'friendly', reply_length: 'standard', clarification_guidance: null, handover_guidance: 'Contracts',
      business_days_only: true, business_timezone: 'Asia/Kolkata',
    });
    assert.ok(S.checkLegacyGuidanceLength({ tone_instructions: 'y'.repeat(2001) }));
    assert.strictEqual(S.checkLegacyGuidanceLength({ tone_instructions: 'fine' }), null);
  });
  await t('weekend sends move to Monday 09:00-09:45 local; weekdays and the rule off are untouched', () => {
    const tz = 'Asia/Kolkata';
    // Sat 19 Dec 2026, 15:00 IST
    const sat = new Date('2026-12-19T09:30:00Z');
    const moved = S.businessDaySendTime(sat, { businessDaysOnly: true, timeZone: tz, random: () => 0 });
    assert.strictEqual(moved.moved, true);
    assert.strictEqual(moved.at.toISOString(), '2026-12-21T03:30:00.000Z'); // Mon 09:00 IST
    const late = S.businessDaySendTime(sat, { businessDaysOnly: true, timeZone: tz, random: () => 0.9999 });
    assert.strictEqual(late.at.toISOString(), '2026-12-21T04:14:00.000Z'); // Mon 09:44 IST
    // Sunday 23:50 IST -> next day Monday
    const sunLate = S.businessDaySendTime(new Date('2026-12-20T18:20:00Z'), { businessDaysOnly: true, timeZone: tz, random: () => 0 });
    assert.strictEqual(sunLate.at.toISOString(), '2026-12-21T03:30:00.000Z');
    // Friday 23:59 IST stays; same UTC instant is Friday in New York too
    const fri = new Date('2026-12-18T18:29:00Z');
    assert.strictEqual(S.businessDaySendTime(fri, { businessDaysOnly: true, timeZone: tz }).moved, false);
    // Same instant: Saturday in Kolkata, Friday in Los Angeles
    const edge = new Date('2026-12-19T02:00:00Z');
    assert.strictEqual(S.businessDaySendTime(edge, { businessDaysOnly: true, timeZone: tz }).moved, true);
    assert.strictEqual(S.businessDaySendTime(edge, { businessDaysOnly: true, timeZone: 'America/Los_Angeles' }).moved, false);
    assert.strictEqual(S.businessDaySendTime(sat, { businessDaysOnly: false, timeZone: tz }).moved, false);
  });
  await t('reply age skips the weekend only when the rule is on; time zone falls back agent -> campaign -> UTC', () => {
    const tz = 'Asia/Kolkata';
    const friEvening = Date.parse('2026-12-18T12:30:00Z'); // Fri 18:00 IST
    const monMorning = Date.parse('2026-12-21T03:30:00Z'); // Mon 09:00 IST
    assert.strictEqual(S.replyAgeMs(friEvening, monMorning, { businessDaysOnly: true, timeZone: tz }), 15 * 3_600_000);
    assert.strictEqual(S.replyAgeMs(friEvening, monMorning, { businessDaysOnly: false, timeZone: tz }), 63 * 3_600_000);
    // DST zone over a weekend still counts real weekday hours (Fri 18:00 -> Mon 09:00 New York, Mar 2027 DST starts Sun)
    const nyFri = Date.parse('2027-03-12T23:00:00Z'); // Fri 18:00 EST
    const nyMon = Date.parse('2027-03-15T13:00:00Z'); // Mon 09:00 EDT
    assert.strictEqual(S.businessElapsedMs(nyFri, nyMon, 'America/New_York'), 15 * 3_600_000);
    assert.strictEqual(S.resolveBusinessTimezone('Europe/London', 'Asia/Kolkata'), 'Europe/London');
    assert.strictEqual(S.resolveBusinessTimezone(null, 'Asia/Kolkata'), 'Asia/Kolkata');
    assert.strictEqual(S.resolveBusinessTimezone('bogus', null), 'UTC');
  });

  // ---- Engine ---------------------------------------------------------------
  await t('the draft request carries the chosen tone, length, guidance and token limit', async () => {
    const agent = { ...baseAgent, mode: 'review', tone_preset: 'friendly', reply_length: 'standard', clarification_guidance: 'Ask for team size.', handover_guidance: 'Hand over refunds.' };
    const { res } = await runEngine(agent, { now: '2026-12-16T06:00:00Z', receivedAt: '2026-12-16T05:55:00Z' });
    assert.strictEqual(res.outcome, 'drafted');
    assert.strictEqual(llmCalls.length, 1);
    const sys = llmCalls[0].messages[0].content;
    assert.ok(sys.includes('Tone: Friendly') && sys.includes('Length: Standard'), sys);
    assert.ok(sys.includes('Ask for team size.') && sys.includes('Hand over refunds.'), sys);
    assert.strictEqual(llmCalls[0].max_completion_tokens, 800);
  });
  await t('autopilot on a Saturday with business days only schedules Monday morning instead of sending', async () => {
    const agent = { ...baseAgent, business_days_only: true }; // no agent zone: uses the campaign's (Kolkata)
    const { res, drafts, runs } = await runEngine(agent, { now: '2026-12-19T09:30:00Z', receivedAt: '2026-12-19T09:25:00Z' });
    assert.strictEqual(sent.length, 0, 'nothing is sent on Saturday');
    assert.strictEqual(res.outcome, 'drafted');
    assert.strictEqual(drafts[0].status, 'scheduled');
    const at = Date.parse(drafts[0].scheduled_send_at);
    assert.ok(at >= Date.parse('2026-12-21T03:30:00Z') && at < Date.parse('2026-12-21T04:15:00Z'), drafts[0].scheduled_send_at);
    assert.ok(/next business day/.test(runs[0].summary), runs[0].summary);
  });
  await t('the same reply on a weekday, or with the rule off, still goes straight out', async () => {
    let r = await runEngine({ ...baseAgent, business_days_only: true }, { now: '2026-12-18T06:00:00Z', receivedAt: '2026-12-18T05:58:00Z' });
    assert.strictEqual(r.res.outcome, 'auto_replied'); assert.strictEqual(sent.length, 1);
    r = await runEngine({ ...baseAgent, business_days_only: false }, { now: '2026-12-19T09:30:00Z', receivedAt: '2026-12-19T09:25:00Z' });
    assert.strictEqual(r.res.outcome, 'auto_replied'); assert.strictEqual(sent.length, 1);
  });
  await t('the agent time zone wins over the campaign time zone', async () => {
    // Sat 02:00 UTC = Sat 07:30 Kolkata but Fri 18:00 Los Angeles
    const r = await runEngine({ ...baseAgent, business_days_only: true, business_timezone: 'America/Los_Angeles' }, { now: '2026-12-19T02:00:00Z', receivedAt: '2026-12-19T01:58:00Z' });
    assert.strictEqual(r.res.outcome, 'auto_replied');
  });

  // ---- Scheduled dispatcher -------------------------------------------------
  const schedDb = (agent, dueIso, inboundIso) => createFakeSupabase({
    ai_reply_drafts: [{ id: 'd1', workspace_id: W, thread_key: 'k', campaign_lead_id: 'cl1', agent_id: agent.id, suggested_body: 'Hi', status: 'scheduled', scheduled_send_at: dueIso, created_at: inboundIso }],
    messages: [{ id: 'm1', workspace_id: W, thread_key: 'k', direction: 'inbound', from_email: 'sam@prospect.com', received_at: inboundIso }],
    workspace_agents: [agent], campaigns: [{ id: CAMPAIGN, workspace_id: W, timezone: 'Asia/Kolkata' }],
    campaign_leads: [{ id: 'cl1', workspace_id: W, campaign_id: CAMPAIGN, lead_id: 'l1', status: 'replied', crm_status: 'interested' }],
    leads: [{ id: 'l1', workspace_id: W, email: 'sam@prospect.com' }], global_blocklist: [], ai_agent_runs: [],
  });
  await t('a held reply goes out on Monday even though the weekend took it past the 24-hour age limit', async () => {
    const agent = { ...baseAgent, audience: 'campaign_leads', business_days_only: true, business_timezone: 'Asia/Kolkata' };
    db = schedDb(agent, '2026-12-21T03:30:00Z', '2026-12-18T12:30:00Z'); // reply Fri 18:00 IST
    sent.length = 0; freeze('2026-12-21T03:31:00Z');
    let r; try { r = await dispatchDueScheduledAutopilotReplies(); } finally { unfreeze(); }
    assert.strictEqual(r.sent, 1, JSON.stringify(r)); assert.strictEqual(sent.length, 1);
    assert.strictEqual(db.tables.ai_reply_drafts[0].status, 'auto_sent');
  });
  await t('without the rule the same old reply is still dropped by the age limit', async () => {
    const agent = { ...baseAgent, audience: 'campaign_leads', business_days_only: false };
    db = schedDb(agent, '2026-12-21T03:30:00Z', '2026-12-18T12:30:00Z');
    sent.length = 0; freeze('2026-12-21T03:31:00Z');
    try { await dispatchDueScheduledAutopilotReplies(); } finally { unfreeze(); }
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(db.tables.ai_reply_drafts[0].status, 'cancelled');
  });
  await t('a scheduled reply that comes due on a Saturday waits for Monday', async () => {
    const agent = { ...baseAgent, audience: 'campaign_leads', business_days_only: true };
    db = schedDb(agent, '2026-12-19T05:00:00Z', '2026-12-19T04:50:00Z');
    sent.length = 0; freeze('2026-12-19T05:01:00Z');
    let r; try { r = await dispatchDueScheduledAutopilotReplies(); } finally { unfreeze(); }
    assert.strictEqual(sent.length, 0); assert.strictEqual(r.processed, 0);
    const d = db.tables.ai_reply_drafts[0];
    assert.strictEqual(d.status, 'scheduled');
    const at = Date.parse(d.scheduled_send_at);
    assert.ok(at >= Date.parse('2026-12-21T03:30:00Z') && at < Date.parse('2026-12-21T04:15:00Z'), d.scheduled_send_at);
  });

  // ---- Settings API ---------------------------------------------------------
  let routeDb;
  mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: routeDb, user: { id: 'u1' } }) });
  mock('lib/email/workspace.ts', {
    getActiveWorkspace: async () => ({ id: W }),
    requireWorkspaceRole: async () => ({ authorized: true }),
    handleWorkspaceError: () => null,
  });
  const { PATCH } = require(path.join(root, 'app/api/email/agents/[id]/route.ts'));
  const call = async (body) => {
    const req = new Request('http://localhost/api/email/agents/' + AGENT_ID, { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const res = await PATCH(req, { params: Promise.resolve({ id: AGENT_ID }) });
    return { status: res.status, json: await res.json() };
  };
  /** A database without the 066 columns: any write that names one fails like PostgREST does. */
  const withoutNewColumns = (inner) => ({
    ...inner,
    from(name) {
      const b = inner.from(name);
      const update = b.update.bind(b);
      b.update = (payload) => {
        if (['tone_preset', 'reply_length', 'business_days_only'].some((k) => k in payload)) {
          const fail = { data: null, error: { code: 'PGRST204', message: "Could not find the 'tone_preset' column" } };
          const chain = new Proxy({}, { get: (_t, prop) => (prop === 'then' ? (r) => r(fail) : () => chain) });
          return chain;
        }
        return update(payload);
      };
      return b;
    },
  });

  await t('saving tone, length, guidance and business days stores them; bad values are refused', async () => {
    routeDb = createFakeSupabase({ workspace_agents: [{ ...baseAgent, mode: 'review' }] });
    let r = await call({ tone_preset: 'matter_of_fact', reply_length: 'thorough', handover_guidance: 'Refunds go to me.', business_days_only: true, business_timezone: 'Europe/London', tone_instructions: 'First names.' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const row = routeDb.tables.workspace_agents[0];
    assert.deepStrictEqual(
      [row.tone_preset, row.reply_length, row.handover_guidance, row.business_days_only, row.business_timezone, row.tone_instructions],
      ['matter_of_fact', 'thorough', 'Refunds go to me.', true, 'Europe/London', 'First names.']
    );
    assert.ok(!r.json.warning);
    r = await call({ tone_preset: 'sarcastic' });
    assert.strictEqual(r.status, 400);
    r = await call({ custom_constraints: 'z'.repeat(2001) });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(routeDb.tables.workspace_agents[0].tone_preset, 'matter_of_fact');
  });
  await t('before the database update, the rest still saves and the page is told why the new settings did not', async () => {
    const inner = createFakeSupabase({ workspace_agents: [{ ...baseAgent, mode: 'review', name: 'Old name' }] });
    routeDb = withoutNewColumns(inner);
    const r = await call({ name: 'New name', tone_preset: 'friendly', business_days_only: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(inner.tables.workspace_agents[0].name, 'New name');
    assert.strictEqual(inner.tables.workspace_agents[0].tone_preset, undefined);
    assert.ok(/database update/.test(r.json.warning || ''), JSON.stringify(r.json));
  });

  console.log(`${ok}/14 reply agent settings checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
