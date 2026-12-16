// Renders the campaign editor with a 2-step campaign and checks the Instantly-style sequence column:
// step cards list each variant's subject, the wait between steps is shown, and timing is collapsed until opened.
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/dashboard/email?tab=campaigns&campaignId=c1' });
const g = global;
g.window = dom.window; g.document = dom.window.document; g.navigator = dom.window.navigator;
for (const k of ['DocumentFragment','Element','HTMLIFrameElement','DOMParser','MutationObserver','Event','KeyboardEvent','MouseEvent','FocusEvent','HTMLTextAreaElement','HTMLInputElement','HTMLDivElement','Text','Range','Selection','SVGElement','InputEvent']) if (dom.window[k]) g[k] = dom.window[k];
g.HTMLElement = dom.window.HTMLElement; g.Node = dom.window.Node; g.sessionStorage = dom.window.sessionStorage; g.localStorage = dom.window.localStorage;
g.CustomEvent = dom.window.CustomEvent; g.getComputedStyle = dom.window.getComputedStyle;
g.requestAnimationFrame = (cb) => setTimeout(cb, 0); g.cancelAnimationFrame = clearTimeout;
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
dom.window.document.execCommand = () => true;
dom.window.ResizeObserver = g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
dom.window.IntersectionObserver = g.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
dom.window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
g.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '..');
const navFile = require.resolve('next/navigation');
require.cache[navFile] = { id: navFile, filename: navFile, loaded: true, exports: {
  useSearchParams: () => new URLSearchParams('campaignId=c1'),
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/dashboard/email',
} };
const step = (n, delay, subjects) => ({ id: 's' + n, step_order: n, schedule_mode: 'relative', delay_days: delay, delay_hours: 0, delay_minutes: 0,
  variants: subjects.map((s, i) => ({ id: `v${n}${i}`, name: 'V' + i, subject: s, body: '<p>hi</p>', weight: 100 / subjects.length })) });
const campaign = { id: 'c1', name: 'Q1 outreach', status: 'draft', timezone: 'Asia/Kolkata', assigned_account_ids: ['a1'],
  steps: [step(1, 0, ['Quick question for {{company}}', 'Idea for {{company}}']), step(2, 3, [''])] };
g.fetch = async (url) => {
  const u = String(url);
  const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  if (/\/api\/email\/campaigns\/c1$/.test(u)) return json({ success: true, campaign });
  if (u.endsWith('/api/email/campaigns')) return json({ success: true, campaigns: [campaign] });
  if (u.includes('/leads')) return json({ success: true, leads: [], total: 0, summary: { total: 0 } });
  return json({ success: true });
};
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { SupabaseCampaignsView } = require(path.join(root, 'components/email/SupabaseCampaignsView.tsx'));
const { ScalePodsTooltipProvider } = require(path.join(root, 'components/email/ui/Tooltip.tsx'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => document.body.textContent || '';
(async () => {
  let pass = 0;
  const r = createRoot(document.getElementById('root'));
  await act(async () => { r.render(React.createElement(ScalePodsTooltipProvider, null, React.createElement(SupabaseCampaignsView, {}))); });
  for (let i = 0; i < 60 && !text().includes('Step 2'); i++) await act(async () => { await sleep(50); });
  assert.ok(text().includes('Sequence') && text().includes('Step 2'), 'sequence column rendered'); console.log('ok sequence column'); pass++;
  assert.ok(text().includes('Quick question for {{company}}') && text().includes('Idea for {{company}}'), 'variant subjects listed'); console.log('ok both variant subjects in step card'); pass++;
  assert.ok(text().includes('Wait 3 days, then'), 'wait label between steps'); console.log('ok wait label'); pass++;
  assert.ok(text().includes('Same thread (no subject)'), 'empty follow-up subject explained'); console.log('ok follow-up subject hint'); pass++;
  const toggle = [...document.querySelectorAll('button[aria-expanded]')].find((b) => b.textContent.includes('When this step sends'));
  assert.ok(toggle && toggle.getAttribute('aria-expanded') === 'false', 'timing collapsed by default');
  assert.ok(!text().includes('Relative Gap'), 'timing controls hidden');
  await act(async () => { toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
  assert.ok(text().includes('Relative Gap'), 'timing controls open'); console.log('ok timing collapsed then opens'); pass++;
  console.log(`${pass}/5`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
