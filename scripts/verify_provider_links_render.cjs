// Renders the compact provider-links row and the table checkbox:
// details hidden by default, one click shows the long value, Copy/Open work, "New" hint clears.
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/dashboard/lead-gen' });
const g = global;
g.window = dom.window; g.document = dom.window.document; g.navigator = dom.window.navigator;
for (const k of ['DocumentFragment','Element','HTMLElement','Node','Event','MouseEvent','PointerEvent','FocusEvent','KeyboardEvent','Text','SVGElement','MutationObserver']) if (dom.window[k]) g[k] = dom.window[k];
g.localStorage = dom.window.localStorage; g.getComputedStyle = dom.window.getComputedStyle;
dom.window.ResizeObserver = g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
dom.window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
g.IS_REACT_ACT_ENVIRONMENT = true;
const navFile = require.resolve('next/navigation');
require.cache[navFile] = { id: navFile, filename: navFile, loaded: true, exports: {
  useSearchParams: () => new URLSearchParams(''), useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => '/dashboard/lead-gen',
} };
const opened = [];
dom.window.open = (u) => { opened.push(u); return null; };
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { ProviderLinksBar, SelectBox } = require(path.resolve(__dirname, '../components/lead-gen/LeadDiscoverView.tsx'));
const links = {
  apollo: { url: 'https://app.apollo.io/#/people?personTitles[]=CEO&LONGURLMARKER' },
  hunter: { url: 'https://hunter.io/discover', aiPrompt: 'Find CEOs at SaaS companies HUNTERPROMPT', domainSearchUrl: null },
  pdl: { url: 'https://dashboard.peopledatalabs.com/query-builder', sqlQuery: "SELECT * FROM person WHERE job_title='ceo' PDLSQL" },
};
(async () => {
  let pass = 0;
  const copies = [];
  const r = createRoot(document.getElementById('root'));
  const Harness = () => {
    const [copied, setCopied] = React.useState(null);
    const [checked, setChecked] = React.useState(false);
    return React.createElement('div', null,
      React.createElement(ProviderLinksBar, { links, copiedKey: copied, toast: null, onCopy: (k, v) => { copies.push([k, v]); setCopied(k); } }),
      React.createElement(SelectBox, { checked, onToggle: () => setChecked((c) => !c), label: 'Select Jane' }));
  };
  await act(async () => { r.render(React.createElement(Harness)); });
  const text = () => document.body.textContent;
  assert.ok(!text().includes('LONGURLMARKER') && !text().includes('HUNTERPROMPT') && !text().includes('PDLSQL'), 'long values hidden by default');
  console.log('ok long link, prompt and SQL hidden by default'); pass++;
  const chips = [...document.querySelectorAll('button[aria-expanded]')];
  assert.deepStrictEqual(chips.map((b) => b.textContent.trim()), ['Apollo', 'Hunter', 'PDL']);
  assert.ok(document.querySelectorAll('[role="group"] svg').length >= 3, 'provider icons shown');
  console.log('ok one chip per provider with its icon'); pass++;
  assert.ok(text().includes('New'), 'new-user hint shown first time');
  await act(async () => { chips[0].click(); });
  assert.ok(text().includes('LONGURLMARKER'), 'click shows Apollo link');
  assert.strictEqual(chips[0].getAttribute('aria-expanded'), 'true');
  assert.ok(!text().includes('New'), 'hint cleared after first use');
  assert.strictEqual(localStorage.getItem('sp.leadDiscover.providerLinksSeen'), '1');
  console.log('ok click expands the link and clears the New hint'); pass++;
  await act(async () => { chips[2].click(); });
  assert.ok(text().includes('PDLSQL') && !text().includes('LONGURLMARKER'), 'one open at a time');
  await act(async () => { chips[2].click(); });
  assert.ok(!text().includes('PDLSQL'), 'click again hides');
  console.log('ok one provider open at a time, toggles closed'); pass++;
  await act(async () => { document.querySelector('button[aria-label="Copy Hunter ai search prompt"]').click(); });
  assert.deepStrictEqual(copies.at(-1), ['hunter-prompt', links.hunter.aiPrompt]);
  await act(async () => { document.querySelector('button[aria-label="Copy and open Apollo"]').click(); });
  assert.deepStrictEqual(copies.at(-1), ['apollo-url', links.apollo.url]);
  assert.deepStrictEqual(opened, [links.apollo.url]);
  console.log('ok Copy copies and Open copies then opens the provider site'); pass++;
  const cb = document.querySelector('button[role="checkbox"]');
  assert.strictEqual(cb.getAttribute('aria-checked'), 'false');
  assert.ok(cb.querySelector('span').className.includes('border-fg-3'), 'unticked box has a visible border');
  await act(async () => { cb.click(); });
  assert.strictEqual(cb.getAttribute('aria-checked'), 'true');
  assert.ok(cb.querySelector('span').className.includes('bg-brand-solid'), 'ticked box is filled');
  console.log('ok checkbox has a visible border and fills when ticked'); pass++;
  console.log(`${pass}/6 passed`);
  await act(async () => { r.unmount(); });
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
