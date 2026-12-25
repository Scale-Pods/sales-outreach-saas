// Renders the open setup guide next to a highlighted element and checks it is compact:
// it sits beside the target (not over it), extras are folded under "More help", one close button.
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div data-guide="email-connect-inbox" id="target"></div><div id="root"></div></body></html>', { url: 'http://localhost/dashboard/email' });
const g = global;
g.window = dom.window; g.document = dom.window.document; g.navigator = dom.window.navigator;
for (const k of ['DocumentFragment','Element','HTMLIFrameElement','DOMParser','MutationObserver','Event','KeyboardEvent','MouseEvent','PointerEvent','FocusEvent','HTMLTextAreaElement','HTMLInputElement','Text','Range','Selection','SVGElement']) if (dom.window[k]) g[k] = dom.window[k];
g.HTMLElement = dom.window.HTMLElement; g.Node = dom.window.Node; g.sessionStorage = dom.window.sessionStorage; g.localStorage = dom.window.localStorage;
g.CustomEvent = dom.window.CustomEvent; g.getComputedStyle = dom.window.getComputedStyle;
g.requestAnimationFrame = (cb) => setTimeout(cb, 16); g.cancelAnimationFrame = clearTimeout;
dom.window.requestAnimationFrame = g.requestAnimationFrame; dom.window.cancelAnimationFrame = g.cancelAnimationFrame;
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
dom.window.ResizeObserver = g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
dom.window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });
Object.defineProperty(dom.window, 'innerHeight', { value: 900, configurable: true });
// Target: a narrow element on the left; the card is 340x320.
dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
  if (this.id === 'target') return { left: 260, top: 200, width: 300, height: 40, right: 560, bottom: 240, x: 260, y: 200 };
  if (this.getAttribute && this.getAttribute('aria-label') === 'Email Setup Guide') return { left: 0, top: 0, width: 340, height: 320, right: 340, bottom: 320, x: 0, y: 0 };
  return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 };
};
g.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '..');
const navFile = require.resolve('next/navigation');
require.cache[navFile] = { id: navFile, filename: navFile, loaded: true, exports: {
  useSearchParams: () => new URLSearchParams(''), useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => '/dashboard/email',
} };
const status = { inboxes: { total: 0, active: 0, needsAttention: 0, dnsHealthyCount: 0 }, trackingDomains: { total: 0, verified: 0 }, leads: { total: 0, inCampaigns: 0 },
  campaigns: { total: 0, withSteps: 0, withInboxes: 0, readyToLaunch: 0, active: 0 }, messaging: { outboundSent: 0, inboundReplies: 0 }, aiAgents: { configured: 0 },
  manualFlags: {}, checkedAt: new Date().toISOString() };
g.fetch = async (url) => {
  const u = String(url);
  const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  if (u.includes('/api/email/guide')) return json({ success: true, state: { status: 'active', stepId: 'connect-inbox', visitedStepIds: [], updatedAt: new Date().toISOString() } });
  if (u.includes('/api/email/setup-status')) return json({ success: true, status });
  return json({ success: true });
};
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { EmailGuideProvider, EmailSetupGuide } = require(path.join(root, 'components/email/EmailSetupGuide.tsx'));
const { AiCopilotProvider } = require(path.join(root, 'components/email/AiCopilotContext.tsx'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let pass = 0;
  const r = createRoot(document.getElementById('root'));
  await act(async () => {
    r.render(React.createElement(AiCopilotProvider, null, React.createElement(EmailGuideProvider, { onNavigateTab() {} }, React.createElement(EmailSetupGuide))));
  });
  const panel = () => document.querySelector('aside[aria-label="Email Setup Guide"]');
  for (let i = 0; i < 40 && !panel(); i++) await act(async () => { await sleep(50); });
  assert.ok(panel(), 'coach open'); console.log('ok coach renders'); pass++;
  for (let i = 0; i < 20 && panel().getAttribute('data-anchor-side') === 'corner'; i++) await act(async () => { await sleep(100); });
  assert.strictEqual(panel().getAttribute('data-anchor-side'), 'right', 'card placed beside the target');
  const left = parseFloat(panel().style.left);
  assert.ok(left >= 560, `card does not cover the target (left=${left})`); console.log('ok card anchored to the right of the target, not on it'); pass++;
  assert.ok(!panel().textContent.includes('Tip:'), 'tip folded away');
  const more = [...panel().querySelectorAll('button')].find((b) => b.textContent.trim() === 'More help');
  assert.ok(more, 'More help toggle');
  await act(async () => { more.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
  assert.ok(panel().textContent.includes('Tip:'), 'tip shown after More help'); console.log('ok extras folded under More help'); pass++;
  const closers = panel().querySelectorAll('button[aria-label="Close setup guide"], button[aria-label="Minimize setup guide"]');
  assert.strictEqual(closers.length, 1, 'one close button'); console.log('ok single close button'); pass++;
  // Step 1 asks which email they use; Gmail people never see SMTP / IMAP steps.
  assert.ok(!panel().textContent.includes('Next Sub-Step'), 'no Next Sub-Step button');
  const radios = [...panel().querySelectorAll('[role="radio"]')];
  assert.strictEqual(radios.length, 3, 'three provider choices');
  assert.strictEqual(radios[0].getAttribute('aria-checked'), 'true', 'Gmail chosen by default');
  const tasksText = () => panel().querySelector('ol[aria-label="What to do"]').textContent;
  assert.ok(!/IMAP|SMTP/.test(tasksText()), 'Gmail path has no SMTP/IMAP steps');
  assert.ok(panel().textContent.includes('Create a Google app password'), 'Google help links shown');
  await act(async () => { radios[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
  assert.ok(/Other provider tab/.test(tasksText()) && /SMTP/.test(tasksText()), 'other provider shows SMTP/IMAP steps');
  assert.ok(!panel().textContent.includes('Create a Google app password'), 'Google links hidden for other provider');
  assert.ok(JSON.parse(window.localStorage.getItem('sp.emailGuide.paths'))['connect-inbox'] === 'other', 'choice remembered');
  assert.ok(radios[2].textContent.includes('Coming soon'), 'Outlook marked coming soon');
  console.log('ok provider choice switches the steps'); pass++;
  const showMe = [...panel().querySelectorAll('button')].filter((b) => b.textContent.includes('Show me'));
  assert.ok(showMe.length >= 1, 'Show me link present'); console.log('ok Show me links'); pass++;
  console.log(`${pass}/6`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
