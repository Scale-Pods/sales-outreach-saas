/**
 * The "Pause AI" button and strip in an open conversation, against a stand-in server.
 * Run: npm test -- ai_pause_button
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const g = global;
g.window = dom.window; g.document = dom.window.document; g.navigator = dom.window.navigator;
for (const k of ['DocumentFragment','Element','MutationObserver','Event','CustomEvent','KeyboardEvent','MouseEvent','FocusEvent','HTMLInputElement','SVGElement','NodeFilter','HTMLAnchorElement','HTMLButtonElement','ShadowRoot']) g[k] = dom.window[k];
g.HTMLElement = dom.window.HTMLElement; g.Node = dom.window.Node; g.getComputedStyle = dom.window.getComputedStyle;
g.requestAnimationFrame = (cb) => setTimeout(cb, 0); g.cancelAnimationFrame = clearTimeout;
dom.window.ResizeObserver = g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
g.IS_REACT_ACT_ENVIRONMENT = true;
const calls = [];
let paused = null;
g.fetch = async (url, init = {}) => {
  const method = init.method || 'GET';
  calls.push([method, String(url), init.body || null]);
  if (method === 'POST') paused = { until: new Date(Date.now() + JSON.parse(init.body).days * 86_400_000).toISOString(), by: 'me@acme.com' };
  if (method === 'DELETE') paused = null;
  return { ok: true, status: 200, json: async () => ({ success: true, paused }) };
};
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { AiPauseButton, AiPauseStrip, useAiPause } = require(path.join(__dirname, '..', 'components/email/UniboxAiPause.tsx'));
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const button = (label) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent).trim() === label);
const click = async (label) => {
  const b = button(label);
  assert.ok(b, `button "${label}"`);
  await act(async () => { b.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
  await tick();
};

function Conversation() {
  const state = useAiPause('thread 1');
  return React.createElement('div', null, React.createElement(AiPauseButton, state), React.createElement(AiPauseStrip, state));
}

(async () => {
  await act(async () => { createRoot(document.getElementById('root')).render(React.createElement(Conversation)); });
  await tick();
  assert.strictEqual(calls[0][1], '/api/email/unibox/threads/thread%201/pause');
  await click('Pause AI for this person');
  await click('7 days');
  assert.deepStrictEqual([calls[1][0], calls[1][2]], ['POST', '{"days":7}']);
  assert.ok(document.body.textContent.includes('AI is paused for this person until'));
  console.log('ok pause for 7 days shows the strip');
  await click('Turn back on');
  assert.strictEqual(calls[2][0], 'DELETE');
  assert.ok(!document.body.textContent.includes('AI is paused for this person until'));
  assert.ok(button('Pause AI for this person'));
  console.log('ok turn back on clears it');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
