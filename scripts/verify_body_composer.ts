import assert from 'node:assert/strict';
import {
  editableTextToHtml,
  formatImageSnippet,
  formatLinkSnippet,
  formatUnsubscribeLinkSnippet,
  hasUnsubscribeLink,
  htmlToEditableText,
  normalizeVariableResolvedUrl,
  previewSenderVars,
  renderPlainTextEmailPreview,
  renderPreviewLines,
  renderPreviewParagraphs,
  renderSafeEmailTemplate,
  sanitizeRenderedHtmlUrls,
  sanitizeUrl,
  tokenizeMarkdownLinksAndImages,
} from '../lib/email/body-composer';
import { LEGACY_BODY_FIXTURES } from './fixtures/legacy_bodies/fixtures';
import {
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  applyUnsubscribeBodyAndFooter,
  flattenHtmlAnchorsToPlainText,
  flattenHtmlForPlainText,
} from '../lib/email/unsubscribe';
import { renderEmailTemplate } from '../lib/email/spintax';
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
    { kind: 'link', text: 'Pricing', url: 'https://example.com/pricing' },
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

  // 16. Link & image round-trip, parentheses in URL, brackets in label, adjacent links, ordering
  const complexVisual =
    '![Hero [v2]](https://cdn.example.com/a_(1).png) See [Docs [API]](https://en.wikipedia.org/wiki/Scale_(tool))[Pricing](https://acme.io/pricing?x=1&y=2)';
  const parsedTokens = tokenizeMarkdownLinksAndImages(complexVisual);
  assert.equal(parsedTokens[0]?.kind, 'image');
  assert.equal((parsedTokens[0] as any)?.alt, 'Hero [v2]');
  assert.equal((parsedTokens[0] as any)?.url, 'https://cdn.example.com/a_(1).png');
  assert.equal(parsedTokens[2]?.kind, 'link');
  assert.equal((parsedTokens[2] as any)?.label, 'Docs [API]');
  assert.equal((parsedTokens[2] as any)?.url, 'https://en.wikipedia.org/wiki/Scale_(tool)');
  assert.equal(parsedTokens[3]?.kind, 'link');
  assert.equal((parsedTokens[3] as any)?.label, 'Pricing');

  const formattedImgVisual = formatImageSnippet('Team "Logo" <1>', 'https://cdn.acme.io/logo.png', 'visual');
  assert.ok(formattedImgVisual?.includes('![Team "Logo" <1>]'));
  const formattedImgWidth = formatImageSnippet('Banner', 'https://cdn.acme.io/b.png', 'visual', 480);
  assert.equal(formattedImgWidth, '<img src="https://cdn.acme.io/b.png" alt="Banner" width="480" />');
  const formattedLinkHtml = formatLinkSnippet('Book <Now> & Save', 'https://acme.io/call', 'html');
  assert.equal(formattedLinkHtml, '<a href="https://acme.io/call">Book &lt;Now&gt; &amp; Save</a>');

  // 17. Security-critical URL sanitizer blocks hostile/obfuscated schemes & allows http(s)
  for (const badUrl of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java%09script:alert(1)',
    'javascript%3aalert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.com/phish',
    'mailto:user@example.com',
    'tel:+15551234',
    'ftp://files.example.com/a',
    'not-a-url',
  ]) {
    assert.equal(sanitizeUrl(badUrl, { allowTemplateVars: true }), null, `Must reject unsafe URL: ${badUrl}`);
  }
  assert.equal(sanitizeUrl('https://acme.io/path_(1)?a=1', { allowTemplateVars: false }), 'https://acme.io/path_(1)?a=1');
  assert.equal(sanitizeUrl('{{website}}', { allowTemplateVars: true }), '{{website}}');
  assert.equal(sanitizeUrl('{{website}}', { allowTemplateVars: false }), null);

  // 18. Render-time resolved-variable re-validation (lead CSV website = javascript:alert(1))
  const templateWithWebsite = '<p>Check <a href="{{website}}">your site</a> or <a href="https://scalepods.io">ours</a>.</p>';
  const resolvedMalicious = renderEmailTemplate(templateWithWebsite, {
    first_name: 'Bad',
    website: 'javascript:alert(1)',
    email: 'bad@evil.com',
  });
  const sanitizedResolved = sanitizeRenderedHtmlUrls(resolvedMalicious);
  assert.ok(!sanitizedResolved.includes('javascript:'), 'Malicious resolved href must be stripped');
  assert.ok(sanitizedResolved.includes('Check your site or <a href="https://scalepods.io">ours</a>.'));

  const previewMalicious = renderPreviewLines(templateWithWebsite, { website: 'javascript:alert(1)' });
  assert.deepEqual(previewMalicious[0], [
    { kind: 'text', text: 'Check ' },
    { kind: 'text', text: 'your site' },
    { kind: 'text', text: ' or ' },
    { kind: 'link', text: 'ours', url: 'https://scalepods.io' },
    { kind: 'text', text: '.' },
  ]);

  // 19. Legacy HTML fixtures preserved verbatim without corruption across Visual <-> HTML
  const legacyHtml =
    '<p style="color:#333">Hi {{first_name}},</p>\n<table width="100%"><tr><td><a href="https://acme.io" style="font-weight:bold" target="_blank">CTA</a><img src="https://acme.io/pic.png" alt="Hero" width="240" style="border-radius:6px" /></td></tr></table>';
  const legacyEditable = htmlToEditableText(legacyHtml);
  assert.ok(legacyEditable.includes('<table width="100%">'), 'Legacy <table> must not be stripped');
  assert.ok(legacyEditable.includes('style="font-weight:bold"'), 'Legacy styled <a> must stay intact');
  assert.ok(legacyEditable.includes('width="240"'), 'Legacy <img> width/style must stay intact');
  assert.equal(editableTextToHtml(legacyEditable), legacyHtml, 'Legacy fixture must round-trip cleanly');

  // 20. Nested spintax + variable adjacency + image plain-text flattening + preview image badge
  const spintaxAdj = '<p>{Hey|{Hello|Hi}} {{first_name}},</p><p><img src="https://cdn.acme.io/pic.png" alt="Revenue Chart" /></p>';
  const adjPreview = renderPreviewLines(spintaxAdj);
  assert.equal(adjPreview[0]?.map((s) => s.text).join(''), 'Hey Alex,');
  assert.deepEqual(adjPreview[1], [{ kind: 'image', text: 'Revenue Chart', url: 'https://cdn.acme.io/pic.png' }]);

  const plainWithImgAndLink = flattenHtmlForPlainText(
    '<p>See <a href="https://acme.io">Acme</a> and <img src="https://acme.io/x.png" alt="Chart preview" /></p>'
  );
  assert.ok(plainWithImgAndLink.includes('Acme (https://acme.io)'));
  assert.ok(plainWithImgAndLink.includes('Chart preview'));
  assert.ok(!plainWithImgAndLink.includes('https://acme.io/x.png'));

  // 21. Ordinary tracking link rewrite works while unsubscribe stays untouched
  const insertedUrls: string[] = [];
  const mockAdminTrack = {
    from() {
      return {
        async insert(rowOrRows: any) {
          for (const row of Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows]) insertedUrls.push(row.destination_url);
          return { error: null };
        },
      };
    },
  };
  const mixedLinksHtml = '<p><a href="https://acme.io/demo">Demo</a> <a href="{{unsubscribe_url}}">Unsub</a></p>';
  const rewrittenMixed = await rewriteHtmlLinksForTracking(mixedLinksHtml, {
    baseUrl: 'https://app.scalepods.example',
    workspaceId: 'ws-1',
    campaignId: 'camp-1',
    campaignLeadId: 'cl-1',
    admin: mockAdminTrack,
  });
  assert.deepEqual(insertedUrls, ['https://acme.io/demo']);
  assert.ok(rewrittenMixed.includes('/api/email/t/c/'));
  assert.ok(rewrittenMixed.includes('href="{{unsubscribe_url}}"'));

  // 22. Item A: Bare-domain & whitespace/uppercase URLs from variable resolution ONLY
  assert.equal(sanitizeUrl('example.com'), null, 'Author-typed scheme-less URL must still be rejected');
  assert.equal(normalizeVariableResolvedUrl('example.com'), 'https://example.com');
  assert.equal(normalizeVariableResolvedUrl('www.example.com/pricing?x=1'), 'https://www.example.com/pricing?x=1');
  assert.equal(normalizeVariableResolvedUrl(' https://example.com '), 'https://example.com');
  assert.equal(normalizeVariableResolvedUrl('HTTPS://EXAMPLE.COM'), 'HTTPS://EXAMPLE.COM');
  assert.equal(normalizeVariableResolvedUrl('javascript:alert(1)'), 'javascript:alert(1)');

  const varUrlCases: Array<[string, string]> = [
    ['example.com', '<a href="https://example.com">Visit</a>'],
    ['www.example.com', '<a href="https://www.example.com">Visit</a>'],
    [' https://example.com ', '<a href="https://example.com">Visit</a>'],
    ['HTTPS://EXAMPLE.COM', '<a href="HTTPS://EXAMPLE.COM">Visit</a>'],
    ['javascript:alert(1)', 'Visit'],
    ['ftp://files.acme.io', 'Visit'],
    ['not a host', 'Visit'],
  ];
  for (const [websiteVal, expectedOut] of varUrlCases) {
    const out = renderSafeEmailTemplate({
      subjectTemplate: 'Hello',
      bodyTemplate: '<a href="{{website}}">Visit</a>',
      lead: { email: 'a@b.com', website: websiteVal },
      unsubscribeUrl: unsubUrl,
    });
    assert.equal(out.body, expectedOut, `Variable resolution mismatch for website=${websiteVal}`);
  }
  const previewBare = renderPreviewLines('<p>[Visit]({{website}})</p>', { website: 'example.com' });
  assert.deepEqual(previewBare[0], [{ kind: 'link', text: 'Visit', url: 'https://example.com' }]);

  // 23. Item B: Legacy mailto: and tel: allowed in render/send sanitizer, blocked when malformed/hostile
  assert.equal(
    sanitizeUrl('mailto:sales@acme.io', { allowMailtoTel: false }),
    null,
    'Editor link/image mode stays strict http(s) only'
  );
  assert.equal(
    sanitizeRenderedHtmlUrls('<a href="mailto:sales@acme.io?subject=Hi">Email</a>'),
    '<a href="mailto:sales@acme.io?subject=Hi">Email</a>'
  );
  assert.equal(
    sanitizeRenderedHtmlUrls('<a href="tel:+1 (555) 123-4567">Call</a>'),
    '<a href="tel:+1 (555) 123-4567">Call</a>'
  );
  for (const badLegacy of [
    '<a href="mailto:not-an-email">Bad Mail</a>',
    '<a href="mailto:javascript:alert(1)">Obfuscated Mail</a>',
    '<a href="tel:javascript:alert(1)">Bad Tel</a>',
    '<a href="tel:12">Short Tel</a>',
    '<a href="ftp://example.com/a">FTP</a>',
  ]) {
    const stripped = sanitizeRenderedHtmlUrls(badLegacy);
    assert.ok(!stripped.includes('<a '), `Must strip unsafe legacy link: ${badLegacy}`);
  }

  // 24. Item D: All 17 legacy HTML & redacted DB body fixtures round-trip & stay idempotent
  for (const fx of LEGACY_BODY_FIXTURES) {
    const vis1 = htmlToEditableText(fx.html);
    const html1 = editableTextToHtml(vis1);
    const vis2 = htmlToEditableText(html1);
    const html2 = editableTextToHtml(vis2);
    if (fx.expectByteIdentical) {
      assert.equal(html1, fx.html, `Fixture ${fx.name} must be byte-identical after HTML->Visual->HTML`);
    }
    assert.equal(vis2, vis1, `Fixture ${fx.name} Visual->HTML->Visual must be idempotent`);
    assert.equal(html2, html1, `Fixture ${fx.name} second HTML pass must be idempotent`);
  }

  // 25. Item E: Scheme-only percent-decoding checks (zero false positives on query/fragment payloads)
  for (const allowedSafeUrl of [
    'https://site.com/?redirect=javascript%3Aalert(1)',
    'https://site.com/a?next=data:text/html',
    'https://site.com/#javascript:',
  ]) {
    assert.equal(sanitizeUrl(allowedSafeUrl), allowedSafeUrl, `Must allow safe URL with query/fragment payload: ${allowedSafeUrl}`);
  }
  for (const blockedUrl of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'java%09script:alert(1)',
    'javascript%3Aalert(1)',
    '&#106;avascript:alert(1)',
    '&#x6a;avascript:alert(1)',
    '  \u0007javascript:alert(1)',
    '//evil.com',
    'data:text/html;base64,PHNjcmlwdD4=',
  ]) {
    assert.equal(sanitizeUrl(blockedUrl), null, `Must block unsafe scheme/entity URL: ${blockedUrl}`);
  }
  assert.equal(
    sanitizeRenderedHtmlUrls('<a href="&#106;avascript:alert(1)">EntityXSS</a>'),
    'EntityXSS'
  );

  // 26. The editor preview reads {{RANDOM | a | b}} and fallbacks as the send does, and signs with the inbox
  const inbox = { display_name: 'Naveen R', sender_first_name: 'Naveen', sender_last_name: 'R' };
  const greeting = '<p>{{RANDOM | Hi | Hello}} {{first_name}},</p>\n<p>{Quick|Short} note for {{company | "your team"}}. {Hi {{first_name}}|Hey}</p>\n<p>{{sender_name}}</p>';
  assert.deepEqual(renderPreviewParagraphs(greeting, previewSenderVars(inbox)), [
    'Hi Alex,',
    'Quick note for Acme Corp. Hi Alex',
    'Naveen R',
  ]);
  assert.deepEqual(renderPreviewParagraphs('<p>{{nickname | "there"}} {{sender_first_name}}</p>', previewSenderVars({ display_name: 'Priya Nair' })), ['there Priya']);
  assert.deepEqual(renderPreviewParagraphs('<p>Best {{sender_name}}</p>', previewSenderVars({})), ['Best ']);

  console.log('verify_body_composer: ALL 26 ASSERTIONS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
