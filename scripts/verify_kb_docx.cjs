/**
 * Word (.docx) knowledge base files: text, headings, tables, entities, bad files, zip bombs.
 * Run: node scripts/verify_kb_docx.cjs
 */
require('tsx/cjs');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { extractDocxText, docxXmlToText } = require(path.join(root, 'lib/email/docx-text.ts'));
const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures/kb', n));
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log('ok', name); };

t('Word file: headings become sections, entities decoded, table rows kept', () => {
  const text = extractDocxText(fx('sample.docx'));
  assert.match(text, /^# Pricing$/m);
  assert.match(text, /^## Refunds$/m);
  assert.match(text, /Starter plan costs \$49\/month & includes 3 inboxes\./);
  assert.match(text, /Plan \| Inboxes/);
  assert.match(text, /Pro \| 10/);
});
t('file saved by LibreOffice is read too', () => {
  const text = extractDocxText(fx('libreoffice.docx'));
  assert.match(text, /Refunds within 14 days/);
  assert.match(text, /Pricing/);
});
t('not a zip gives empty text, no crash', () => assert.strictEqual(extractDocxText(fx('notazip.docx')), ''));
t('zip bomb (40 MB inside) is refused quickly', () => {
  const start = Date.now();
  assert.strictEqual(extractDocxText(fx('bomb.docx')), '');
  assert.ok(Date.now() - start < 2000);
});
t('deleted (tracked-change) text is left out; tabs and breaks kept', () => {
  const xml = '<w:p><w:r><w:t>Keep</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:tab/><w:t>me</w:t><w:br/><w:t>next &#8364;5</w:t></w:r></w:p>';
  assert.strictEqual(docxXmlToText(xml), 'Keep me\nnext €5');
});
console.log(`${ok}/5 Word file checks passed`);
