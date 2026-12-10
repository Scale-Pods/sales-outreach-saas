import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { SafeAiMarkdown } from '../components/email/SafeAiMarkdown';
import {
  redactSupportTranscript,
  sanitizeMarkdownHref,
} from '../lib/ai/ui/markdown-safety';

const mockRouter: any = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: async () => {},
};

function renderMarkdownHtml(markdown: string): string {
  return renderToStaticMarkup(
    React.createElement(
      AppRouterContext.Provider,
      { value: mockRouter },
      React.createElement(SafeAiMarkdown, { content: markdown })
    )
  );
}

function main() {
  // 1. sanitizeMarkdownHref blocking tests
  const blockedInputs = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.com',
    '/\\evil.com',
    '/dashboard/../admin',
    '%2f%2fevil.com',
    '%6a%61%76%61%73%63%72%69%70%74:alert(1)',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'http://insecure.example.com/path',
    '/dashboard/admin',
    '/dashboard/email?tab=nonexistent',
  ];

  for (const href of blockedInputs) {
    const res = sanitizeMarkdownHref(href);
    assert.equal(res.safe, false, `Expected blocked href: ${href}`);
    assert.equal(res.kind, 'blocked', `Expected kind=blocked for: ${href}`);
  }

  // Allowed internal & HTTPS external links
  const fleet = sanitizeMarkdownHref('/dashboard/email?tab=fleet');
  assert.equal(fleet.safe, true);
  assert.equal(fleet.kind, 'internal');
  assert.equal(fleet.href, '/dashboard/email?tab=fleet');

  const creds = sanitizeMarkdownHref('/dashboard/credentials');
  assert.equal(creds.safe, true);
  assert.equal(creds.kind, 'internal');

  const ext = sanitizeMarkdownHref('https://docs.scalepods.co/deliverability');
  assert.equal(ext.safe, true);
  assert.equal(ext.kind, 'external');
  assert.equal(ext.href, 'https://docs.scalepods.co/deliverability');
  console.log('✓ Test 1 passed: sanitizeMarkdownHref blocks XSS/traversal schemes and permits safe routes + HTTPS');

  // 2. SafeAiMarkdown XSS neutralization & rel="noopener noreferrer" enforcement
  const maliciousMd = [
    'Hello <script>alert(1)</script> prospect!',
    '',
    'Look at this image: <img src=x onerror=alert(1)>',
    '',
    'Blocked link: [Click Trap](%6a%61%76%61%73%63%72%69%70%74:alert(1))',
    '',
    'External link: [Docs](https://docs.scalepods.co/spf)',
    '',
    'Internal link: [Email Fleet](/dashboard/email?tab=fleet)',
  ].join('\n');

  const rendered = renderMarkdownHtml(maliciousMd);
  assert.ok(!rendered.includes('<script'), 'Raw <script> tag must NEVER appear in rendered HTML');
  assert.ok(!rendered.includes('<img'), 'Raw <img> tag must NEVER appear in rendered HTML');
  assert.ok(!rendered.toLowerCase().includes('javascript:'), 'javascript: href must NEVER appear in rendered HTML');
  assert.ok(rendered.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Script payload should be escaped as text');
  assert.ok(rendered.includes('&lt;img src=x onerror=alert(1)&gt;'), 'Img payload should be escaped as text');
  assert.ok(
    rendered.includes('href="https://docs.scalepods.co/spf"') &&
      rendered.includes('rel="noopener noreferrer"') &&
      rendered.includes('target="_blank"'),
    'External https:// links must include target="_blank" rel="noopener noreferrer"'
  );
  console.log('✓ Test 2 passed: SafeAiMarkdown escapes raw HTML/XSS payloads and enforces noopener noreferrer');

  // 3. Support PII & Secret Redaction
  const dirtyTranscript = [
    'Customer email: alice.prospect@acme-corp.io and phone +1 (415) 555-0199',
    'Auth header: Authorization: Bearer superSecretToken_123456',
    'JWT: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    'OpenAI key: sk-proj-abc123def456ghi789jkl012',
    'Stripe/Live key: sk_live_51H9xyzSecretKeyValue',
    'Razorpay key: rzp_live_AbCdEfGh123456',
    'Password: password=MySuperSecretPass123!',
  ].join('\n');

  const redacted = redactSupportTranscript(dirtyTranscript);
  assert.ok(!redacted.includes('alice.prospect@acme-corp.io'), 'Email must be redacted');
  assert.ok(!redacted.includes('555-0199'), 'Phone must be redacted');
  assert.ok(!redacted.includes('superSecretToken_123456'), 'Bearer token must be redacted');
  assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'JWT must be redacted');
  assert.ok(!redacted.includes('sk-proj-abc123def456ghi789jkl012'), 'OpenAI sk- key must be redacted');
  assert.ok(!redacted.includes('sk_live_51H9xyzSecretKeyValue'), 'sk_live_ key must be redacted');
  assert.ok(!redacted.includes('rzp_live_AbCdEfGh123456'), 'rzp_live_ key must be redacted');
  assert.ok(!redacted.includes('MySuperSecretPass123!'), 'Password literal must be redacted');
  console.log('✓ Test 3 passed: redactSupportTranscript strips emails, phones, Bearer/JWTs, and API keys');
  console.log('ALL AI UI SAFETY CHECKS PASSED');
}

main();
