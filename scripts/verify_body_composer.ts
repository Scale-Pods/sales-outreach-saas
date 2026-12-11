import assert from 'node:assert/strict';
import {
  editableTextToHtml,
  formatUnsubscribeLinkSnippet,
  hasUnsubscribeLink,
  htmlToEditableText,
  renderPlainTextEmailPreview,
  renderPreviewLines,
  renderPreviewParagraphs,
} from '../lib/email/body-composer';
import {
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  applyUnsubscribeBodyAndFooter,
  flattenHtmlAnchorsToPlainText,
} from '../lib/email/unsubscribe';
import { rewriteHtmlLinksForTracking } from '../lib/email/supabase-dispatch';
import { hasCampaignEditRole, isAllowedTestSendRecipient } from '../lib/email/test-send-policy';
import { detectOptOutStepCopy } from '../lib/email/ai-ops-agent';

async function main() {
  // 1. HTML -> Visual editable text strips <p> / <br /> while keeping {{vars}} and {Spintax}
  const rawHtml =
    '<p>{Hi|Hello|Hey} {{first_name}},</p>\n<p>Saw {{company}} is hiring.<br />Worth a quick chat?</p>';
  const visual = htmlToEditableText(rawHtml);
  assert.equal(
    visual,
    '{Hi|Hello|Hey} {{first_name}},\n\nSaw {{company}} is hiring.\nWorth a quick chat?'
  );
  assert.ok(!visual.includes('<p>'), 'Visual text must not expose <p> tags');
  assert.ok(!visual.includes('<br'), 'Visual text must not expose <br> tags');

  // 2. Visual editable text -> HTML round-trip produces valid <p> and <br /> tags
  const backToHtml = editableTextToHtml(visual);
  assert.equal(
    backToHtml,
    '<p>{Hi|Hello|Hey} {{first_name}},</p>\n<p>Saw {{company}} is hiring.<br />Worth a quick chat?</p>'
  );

  // 3. HTML entities round-trip cleanly
  const entityText = htmlToEditableText('<p>R&amp;D &lt;team&gt; at {{company}}</p>');
  assert.equal(entityText, 'R&D <team> at {{company}}');
  assert.equal(editableTextToHtml(entityText), '<p>R&amp;D &lt;team&gt; at {{company}}</p>');

  // 4. Explicit HTML source is preserved without double-wrapping
  const customHtml = '<div class="wrap"><p>Hello {{first_name}}</p></div>';
  assert.equal(editableTextToHtml(customHtml), customHtml);

  // 5. Preview resolves Spintax deterministically and substitutes sample lead vars
  const preview = renderPreviewParagraphs(backToHtml);
  assert.deepEqual(preview, [
    'Hi Alex,',
    'Saw Acme Corp is hiring.\nWorth a quick chat?',
  ]);

  // 6. Empty inputs return empty cleanly
  assert.equal(htmlToEditableText(''), '');
  assert.equal(editableTextToHtml('   '), '');
  assert.deepEqual(renderPreviewParagraphs(''), []);

  // 7. Custom unsubscribe link text round-trips cleanly across Visual <-> HTML
  const mdUnsub = formatUnsubscribeLinkSnippet('Opt out anytime', 'visual');
  assert.equal(mdUnsub, '[Opt out anytime]({{unsubscribe_url}})');
  const htmlUnsub = formatUnsubscribeLinkSnippet('Opt out anytime', 'html');
  assert.equal(htmlUnsub, '<a href="{{unsubscribe_url}}">Opt out anytime</a>');

  const combinedVisual = `Hi {{first_name}},\n\nSee pricing at [Pricing](https://example.com/pricing).\n\n${mdUnsub}`;
  const combinedHtml = editableTextToHtml(combinedVisual);
  assert.ok(
    combinedHtml.includes('<a href="https://example.com/pricing">Pricing</a>'),
    'Normal HTTP links must stay intact across Visual -> HTML'
  );
  assert.ok(
    combinedHtml.includes('<a href="{{unsubscribe_url}}">Opt out anytime</a>'),
    'Custom unsubscribe link text must round-trip to HTML anchor'
  );
  assert.equal(htmlToEditableText(combinedHtml), combinedVisual);

  // 8. Hostile characters (<script>, quotes, brackets) are escaped safely in both modes
  const hostileInput = '<script>alert("xss")</script> [Opt & Out]';
  const hostileVisual = formatUnsubscribeLinkSnippet(hostileInput, 'visual');
  assert.ok(hostileVisual.includes('\\[Opt & Out\\]'), 'Brackets escaped in Markdown mode');
  const hostileVisualToHtml = editableTextToHtml(hostileVisual);
  assert.ok(!hostileVisualToHtml.includes('<script>'), 'Script tag must be entity-escaped in HTML');
  assert.ok(hostileVisualToHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));

  const hostileHtmlDirect = formatUnsubscribeLinkSnippet(hostileInput, 'html');
  assert.ok(!hostileHtmlDirect.includes('<script>'), 'Direct HTML mode must escape <script>');
  assert.ok(hostileHtmlDirect.includes('&lt;script&gt;'));

  // 9. Non-clickable preview segments & normal link preservation
  const previewLines = renderPreviewLines(combinedHtml);
  assert.deepEqual(previewLines[1], [
    { kind: 'text', text: 'See pricing at ' },
    { kind: 'link', text: 'Pricing' },
    { kind: 'text', text: '.' },
  ]);
  assert.deepEqual(previewLines[2], [{ kind: 'unsub_link', text: 'Opt out anytime' }]);

  // 10. Canonical hasUnsubscribeLink detection (anchor, markdown, bare variable, Spintax)
  assert.equal(hasUnsubscribeLink('<p><a href="{{unsubscribe_url}}">Leave list</a></p>'), true);
  assert.equal(hasUnsubscribeLink('[Stop emails]({{unsubscribe_url}})'), true);
  assert.equal(hasUnsubscribeLink('Unsubscribe: {{unsubscribe_url}}'), true);
  assert.equal(hasUnsubscribeLink('{No thanks|Stop emails}: {{unsubscribe_link}}'), true);
  assert.equal(
    hasUnsubscribeLink('Click {here|below} -> [Opt out]({{unsubscribe_url}})'),
    true
  );
  assert.equal(
    hasUnsubscribeLink('<p>Just following up on Acme Corp.</p>'),
    false
  );

  // 11. Fallback footer injection suppression vs inclusion logic
  const unsubUrl = 'https://app.scalepods.example/api/email/unsubscribe?token=abc123';
  const withInlineUnsub = applyUnsubscribeBodyAndFooter({
    body: '<p>Hi there</p><p><a href="{{unsubscribe_url}}">Remove me</a></p>',
    isHtml: true,
    unsubscribeUrl: unsubUrl,
    shouldAppendFallbackFooter: true,
  });
  assert.ok(withInlineUnsub.includes(`<a href="${unsubUrl}">Remove me</a>`));
  assert.ok(
    !withInlineUnsub.includes(FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX),
    'Fallback footer must NOT be appended when inline unsubscribe link exists'
  );

  const withoutInlineUnsub = applyUnsubscribeBodyAndFooter({
    body: '<p>Hi there</p>',
    isHtml: true,
    unsubscribeUrl: unsubUrl,
    shouldAppendFallbackFooter: true,
  });
  assert.ok(
    withoutInlineUnsub.includes("Don&apos;t want to receive future emails?") ||
      withoutInlineUnsub.includes(FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX)
  );
  assert.ok(withoutInlineUnsub.includes(FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT));

  // 12. Plain-text output retains readable anchor URL & preserves other links
  const plainPreview = renderPlainTextEmailPreview(combinedHtml, unsubUrl);
  assert.ok(plainPreview.includes('Pricing (https://example.com/pricing)'));
  assert.ok(plainPreview.includes(`Opt out anytime (${unsubUrl})`));
  assert.equal(
    flattenHtmlAnchorsToPlainText('<a href="https://scalepods.io">ScalePods</a> and <a href="{{unsubscribe_url}}">Unsub</a>'),
    'ScalePods (https://scalepods.io) and Unsub ({{unsubscribe_url}})'
  );

  // 13. Click-tracking rewriter NEVER rewrites {{unsubscribe_url}} or /api/email/unsubscribe links
  let trackingInsertCalled = false;
  const mockAdminFailOnCall = {
    from() {
      trackingInsertCalled = true;
      throw new Error('tracking_links.insert must not be called for unsubscribe URLs');
    },
  };

  const unsubOnlyHtml =
    '<p><a href="{{unsubscribe_url}}">Opt out</a></p>' +
    '<p><a href="https://app.scalepods.example/api/email/unsubscribe?token=tok1">Unsubscribe</a></p>';
  const trackedResult = await rewriteHtmlLinksForTracking(unsubOnlyHtml, {
    baseUrl: 'https://app.scalepods.example',
    workspaceId: 'ws-1',
    campaignId: 'camp-1',
    campaignLeadId: 'cl-1',
    admin: mockAdminFailOnCall,
  });
  assert.equal(trackedResult, unsubOnlyHtml);
  assert.equal(trackingInsertCalled, false, 'Must skip tracking_links DB calls for unsubscribe links');

  // 14. Test-send authorization & anti-relay recipient policy
  assert.equal(hasCampaignEditRole('owner', true), true);
  assert.equal(hasCampaignEditRole('admin', false), true);
  assert.equal(hasCampaignEditRole('member', false), true);
  assert.equal(hasCampaignEditRole('viewer', false), false);
  assert.equal(hasCampaignEditRole('readonly', false), false);
  assert.equal(hasCampaignEditRole(null, false), false);

  const allowedSet = ['rep@acme.io', 'teammate@acme.io'];
  assert.equal(isAllowedTestSendRecipient('REP@acme.io ', allowedSet), true);
  assert.equal(isAllowedTestSendRecipient('teammate@acme.io', allowedSet), true);
  assert.equal(isAllowedTestSendRecipient('external-victim@target.com', allowedSet), false);
  assert.equal(isAllowedTestSendRecipient('invalid-email', allowedSet), false);

  // 15. AI step copy guardrail: allow real {{unsubscribe_url}} links, block fake/reply opt-out wording
  assert.equal(
    detectOptOutStepCopy('<p>Hi {{first_name}}</p><p><a href="{{unsubscribe_url}}">Opt out anytime</a></p>'),
    null,
    'Real HTML {{unsubscribe_url}} link must be allowed'
  );
  assert.equal(
    detectOptOutStepCopy('No thanks? To unsubscribe, [click here]({{unsubscribe_url}}).'),
    null,
    'Markdown {{unsubscribe_url}} link with intro phrase must be allowed'
  );
  assert.ok(
    detectOptOutStepCopy('<p>Click here to unsubscribe</p>'),
    'Plain/non-functional unsubscribe text WITHOUT {{unsubscribe_url}} must be blocked'
  );
  assert.ok(
    detectOptOutStepCopy('<p><a href="#">Click here to unsubscribe</a></p>'),
    'Fake anchor pointing to # instead of {{unsubscribe_url}} must be blocked'
  );
  assert.ok(
    detectOptOutStepCopy('<p>Reply STOP to opt out</p><p><a href="{{unsubscribe_url}}">Unsub</a></p>'),
    'Reply STOP instruction must still be blocked even if link exists'
  );
  assert.ok(
    detectOptOutStepCopy('<p>We have unsubscribed you from our list.</p>'),
    'Reply/opt-out acknowledgement copy must still be blocked'
  );

  console.log('verify_body_composer: ALL 15 ASSERTIONS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
