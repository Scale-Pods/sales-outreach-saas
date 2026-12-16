require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/dashboard/email?tab=unibox&thread=t1' });
const g = global;
g.window = dom.window; g.document = dom.window.document; g.navigator = dom.window.navigator;
for (const k of ['DocumentFragment','Element','HTMLIFrameElement','DOMParser','MutationObserver','Event','KeyboardEvent','MouseEvent','FocusEvent','HTMLTextAreaElement','HTMLInputElement','Text','Range','Selection','SVGElement']) if (dom.window[k]) g[k] = dom.window[k];
g.HTMLElement = dom.window.HTMLElement; g.Node = dom.window.Node; g.sessionStorage = dom.window.sessionStorage; g.localStorage = dom.window.localStorage;
g.CustomEvent = dom.window.CustomEvent; g.getComputedStyle = dom.window.getComputedStyle;
g.requestAnimationFrame = (cb) => setTimeout(cb, 0); g.cancelAnimationFrame = clearTimeout;
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
dom.window.ResizeObserver = g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
dom.window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
g.IS_REACT_ACT_ENVIRONMENT = true;

const root = path.resolve(__dirname, '..');
const navFile = require.resolve('next/navigation');
require.cache[navFile] = { id: navFile, filename: navFile, loaded: true, exports: {
  useSearchParams: () => new URLSearchParams('thread=t1'),
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/dashboard/email',
} };

let replyMode = 'fail';
let replyCalls = 0;
const msg = { id: 'm1', direction: 'inbound', from_email: 'lead@x.com', to_email: 'me@y.com', subject: 'Hi', body_text: 'hello', received_at: new Date().toISOString() };
g.fetch = async (url, init = {}) => {
  const u = String(url);
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (u.includes('/reply')) {
    replyCalls++;
    if (replyMode === 'fail') return json(500, { success: false, error: 'Mailbox disconnected' });
    if (replyMode === 'conflict') return json(409, { success: false, code: 'THREAD_CONFLICT' });
    return json(200, { success: true });
  }
  if (u.includes('/unibox/threads/t1/notes')) return json(200, { success: true, notes: [] });
  if (u.includes('/unibox/threads/t1/ai-draft')) return json(200, { success: true, draft: null });
  if (u.includes('/unibox/threads/t1')) return json(200, { success: true, messages: [msg], lead: { id: 'l1', email: 'lead@x.com', name: 'Lead' }, campaign: null, account: null, campaign_lead: null, crm_status: 'lead' });
  if (u.includes('/unibox/threads')) return json(200, { success: true, threads: [{ thread_key: 't1', threadKey: 't1', latest_message: { ...msg, snippet: 'hello', is_read: false }, unread_count: 1, total_messages: 1, lead: { email: 'lead@x.com', name: 'Lead' } }], next_cursor: null });
  return json(200, { success: true });
};

const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { SupabaseUniboxView } = require(path.join(root, 'components/email/SupabaseUniboxView.tsx'));
const { ScalePodsTooltipProvider } = require(path.join(root, 'components/email/ui/Tooltip.tsx'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const findComposer = () => document.querySelector('textarea[placeholder^="Reply to"]');
const setValue = (el, v) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
};
const ctrlEnter = (el) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));

(async () => {
  const r = createRoot(document.getElementById('root'));
  await act(async () => { r.render(React.createElement(ScalePodsTooltipProvider, null, React.createElement(SupabaseUniboxView))); });
  for (let i = 0; i < 40 && !findComposer(); i++) await act(async () => { await sleep(50); });
  let ta = findComposer();
  assert.ok(ta, 'composer rendered');

  // 1. failed send keeps the text
  await act(async () => { setValue(ta, 'My important reply'); });
  await act(async () => { ctrlEnter(findComposer()); });
  assert.strictEqual(findComposer().value, '', 'composer cleared during undo window');
  await act(async () => { await sleep(5600); });
  assert.strictEqual(replyCalls, 1);
  assert.strictEqual(findComposer().value, 'My important reply', 'draft restored after failed send');
  console.log('ok failed send restores draft');

  // 2. conflict keeps the text
  replyMode = 'conflict';
  await act(async () => { ctrlEnter(findComposer()); });
  await act(async () => { await sleep(5600); });
  assert.strictEqual(replyCalls, 2);
  assert.strictEqual(findComposer().value, 'My important reply', 'draft restored after conflict');
  console.log('ok conflict restores draft');

  // 3. success clears it
  replyMode = 'ok';
  await act(async () => { ctrlEnter(findComposer()); });
  await act(async () => { await sleep(5600); });
  assert.strictEqual(replyCalls, 3);
  assert.strictEqual(findComposer().value, '', 'composer empty after success');
  console.log('ok success clears draft');
  console.log('3/3');
  await act(async () => { r.unmount(); });
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
