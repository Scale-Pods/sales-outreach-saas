import assert from 'node:assert/strict';
import {
  editableTextToHtml,
  renderSafeEmailTemplate,
} from '../lib/email/body-composer';
import {
  applyUnsubscribeBodyAndFooter,
  buildUnsubscribeUrl,
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  flattenHtmlForPlainText,
  formatListUnsubscribeHeader,
} from '../lib/email/unsubscribe';
import { rewriteHtmlLinksForTracking } from '../lib/email/supabase-dispatch';

process.env.UNSUBSCRIBE_TOKEN_SECRET = 'verify-send-pipeline-secret-32chars';

async function runPipelineSimulation(opts: {
  bodyTemplate: string;
  lead: Record<string, any>;
  appendUnsubscribeFooter: boolean;
  insertUnsubscribeHeader?: boolean;
}) {
  const unsubUrl = buildUnsubscribeUrl('https://sales.scalepods.tech', {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    email: opts.lead.email,
    campaignId: '22222222-2222-4222-8222-222222222222',
    leadId: '33333333-3333-4333-8333-333333333333',
  });

  const { subject, body: safeResolved } = renderSafeEmailTemplate({
    subjectTemplate: 'Hi {{first_name}}',
    bodyTemplate: opts.bodyTemplate,
    lead: opts.lead,
    sender: {
      display_name: 'Sam Taylor',
      email: 'sam@scalepods.tech',
    },
    unsubscribeUrl: unsubUrl,
  });

  const shouldAppendFooter =
    opts.insertUnsubscribeHeader !== false && opts.appendUnsubscribeFooter;

  // 1) HTML branch + click-tracking rewrite + fallback footer
  const trackingInserts: string[] = [];
  const mockAdmin = {
    from() {
      return {
        async insert(rowOrRows: any) {
          for (const row of Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows]) trackingInserts.push(row.destination_url);
          return { error: null };
        },
      };
    },
  };

  const trackedHtml = await rewriteHtmlLinksForTracking(safeResolved, {
    baseUrl: 'https://sales.scalepods.tech',
    workspaceId: '11111111-1111-4111-8111-111111111111',
    campaignId: '22222222-2222-4222-8222-222222222222',
    campaignLeadId: '44444444-4444-4444-8444-444444444444',
    admin: mockAdmin,
  });

  const finalHtml = applyUnsubscribeBodyAndFooter({
    body: trackedHtml,
    isHtml: true,
    unsubscribeUrl: unsubUrl,
    shouldAppendFallbackFooter: shouldAppendFooter,
  });

  // 2) Plain-text branch
  const plainPreFooter = flattenHtmlForPlainText(safeResolved)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const finalText = applyUnsubscribeBodyAndFooter({
    body: plainPreFooter,
    isHtml: false,
    unsubscribeUrl: unsubUrl,
    shouldAppendFallbackFooter: shouldAppendFooter,
  });

  // 3) RFC 8058 Headers
  const hdrs =
    opts.insertUnsubscribeHeader !== false
      ? formatListUnsubscribeHeader(unsubUrl, 'sam@scalepods.tech')
      : null;

  return {
    unsubUrl,
    subject,
    finalHtml,
    finalText,
    hdrs,
    trackingInserts,
  };
}

async function main() {
  const baseLead = {
    first_name: 'Alice',
    company: 'Acme',
    email: 'alice@acme.io',
    website: 'https://acme.io',
  };

  // Case C1: Body with {{unsubscribe_url}} variable only
  const c1 = await runPipelineSimulation({
    bodyTemplate: '<p>Hi {{first_name}}, opt out: {{unsubscribe_url}}</p>',
    lead: baseLead,
    appendUnsubscribeFooter: true,
  });
  assert.ok(c1.finalHtml.includes(c1.unsubUrl), 'C1 HTML must contain exact unsubUrl');
  assert.ok(c1.finalText.includes(c1.unsubUrl), 'C1 Text must contain exact unsubUrl');
  assert.ok(!c1.finalHtml.includes(FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX), 'C1 no duplicate footer');
  assert.equal(c1.hdrs?.listUnsubscribePost, 'List-Unsubscribe=One-Click');
  assert.ok(c1.hdrs?.listUnsubscribe.includes(`<${c1.unsubUrl}>`));

  // Case C2: Body with [Click here to unsubscribe]({{unsubscribe_url}}) converted from Visual mode
  const c2Html = editableTextToHtml('Hi {{first_name}},\n\n[Click here to unsubscribe]({{unsubscribe_url}})');
  const c2 = await runPipelineSimulation({
    bodyTemplate: c2Html,
    lead: baseLead,
    appendUnsubscribeFooter: true,
  });
  assert.ok(c2.finalHtml.includes(`<a href="${c2.unsubUrl}">Click here to unsubscribe</a>`), 'C2 HTML link intact');
  assert.ok(c2.finalText.includes(`Click here to unsubscribe (${c2.unsubUrl})`), 'C2 Text link intact');
  assert.equal(c2.trackingInserts.length, 0, 'C2 unsubscribe URL must NEVER be rewritten for click tracking');

  // Case C3: Body with <a href="{{unsubscribe_url}}" ...> plus extra attributes
  const c3 = await runPipelineSimulation({
    bodyTemplate: '<p>Hello {{first_name}}</p><p><a href="{{unsubscribe_url}}" style="color:#666" target="_blank">Opt out</a></p>',
    lead: baseLead,
    appendUnsubscribeFooter: true,
  });
  assert.ok(c3.finalHtml.includes(`href="${c3.unsubUrl}"`), 'C3 styled unsub anchor preserved');
  assert.ok(c3.finalText.includes(`Opt out (${c3.unsubUrl})`), 'C3 Text preserves unsub URL');
  assert.equal(c3.trackingInserts.length, 0, 'C3 unsub URL never rewritten by click tracking');

  // Case C4: Body with NO unsubscribe link and append_unsubscribe_footer = true
  const c4 = await runPipelineSimulation({
    bodyTemplate: '<p>Hi {{first_name}}, checking out <a href="https://scalepods.io/demo">demo</a>.</p>',
    lead: baseLead,
    appendUnsubscribeFooter: true,
  });
  assert.ok(c4.finalHtml.includes(c4.unsubUrl), 'C4 fallback HTML footer must contain unsubUrl');
  assert.ok(c4.finalHtml.includes(FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT));
  assert.ok(c4.finalText.includes(`Unsubscribe: ${c4.unsubUrl}`), 'C4 fallback Text must contain unsubUrl');
  assert.deepEqual(c4.trackingInserts, ['https://scalepods.io/demo'], 'Only ordinary demo link click-tracked');

  // Case C5: Body with NO unsubscribe link and append_unsubscribe_footer = false
  const c5 = await runPipelineSimulation({
    bodyTemplate: '<p>Hi {{first_name}}, quick note.</p>',
    lead: baseLead,
    appendUnsubscribeFooter: false,
    insertUnsubscribeHeader: true,
  });
  assert.ok(!c5.finalHtml.includes(c5.unsubUrl), 'C5 must NOT append footer when disabled');
  assert.ok(!c5.finalText.includes(c5.unsubUrl), 'C5 text must NOT append footer when disabled');
  assert.ok(c5.hdrs?.listUnsubscribe.includes(`<${c5.unsubUrl}>`), 'C5 header MUST still be present');

  // Case C6: Same as C1-C4 with hostile lead website = javascript:alert(1)
  const hostileLead = { ...baseLead, website: 'javascript:alert(1)' };
  for (const tpl of [
    '<p>Site: <a href="{{website}}">Visit</a> | {{unsubscribe_url}}</p>',
    editableTextToHtml('Site: [Visit]({{website}})\n\n[Click here to unsubscribe]({{unsubscribe_url}})'),
    '<p>Site: <a href="{{website}}">Visit</a></p><p><a href="{{unsubscribe_url}}" class="unsub">Opt out</a></p>',
    '<p>Site: <a href="{{website}}">Visit</a></p>',
  ]) {
    const res = await runPipelineSimulation({
      bodyTemplate: tpl,
      lead: hostileLead,
      appendUnsubscribeFooter: true,
    });
    assert.ok(!res.finalHtml.includes('javascript:'), 'C6 must neutralize javascript: href');
    assert.ok(res.finalHtml.includes('Visit'), 'C6 keeps plain label text Visit');
    assert.ok(res.finalHtml.includes(res.unsubUrl), 'C6 HTML keeps unsubUrl');
    assert.ok(res.finalText.includes(res.unsubUrl), 'C6 Text keeps unsubUrl');
    assert.equal(res.trackingInserts.length, 0, 'C6 neither malicious href nor unsubUrl tracked');
  }

  // Case C7: Lead values containing literal "unsubscribe" or "{{unsubscribe_url}}"
  const sneakyLead = {
    first_name: 'unsubscribe',
    company: '{{unsubscribe_url}}',
    email: 'sneaky@acme.io',
  };
  const c7 = await runPipelineSimulation({
    bodyTemplate: '<p>Hi {{first_name}} at {{company}}</p>',
    lead: sneakyLead,
    appendUnsubscribeFooter: true,
  });
  // Lead cannot bypass footer detection or inject fake {{unsubscribe_url}}
  assert.ok(c7.finalHtml.includes(c7.unsubUrl), 'C7 fallback footer still injected cleanly');
  assert.ok(c7.finalText.includes(c7.unsubUrl), 'C7 text footer still injected cleanly');
  assert.equal(
    c7.finalHtml.split(c7.unsubUrl).length - 1,
    1,
    'C7 exact single valid unsubUrl present (lead {{unsubscribe_url}} not resolved)'
  );

  console.log('verify_send_pipeline: ALL 7 PIPELINE CASES PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
