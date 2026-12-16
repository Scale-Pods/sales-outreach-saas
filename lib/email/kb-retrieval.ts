import { createHash } from 'node:crypto';

/**
 * Vectorless retrieval for Reply Agent knowledge bases.
 *
 * Documents are split into section-aware chunks (headings, Q&A pairs, CSV rows
 * with their header), then ranked with BM25 against the prospect's latest
 * message. Nothing is embedded or stored: chunking a 250K-char knowledge base
 * takes a few milliseconds and the index is cached per document text.
 *
 * Token policy: a small knowledge base is sent whole (stable order, so the
 * provider's prompt cache can reuse it); a larger one is cut to the best
 * passages within `budgetChars`, plus a short "overview" chunk so the agent
 * always knows what the company sells.
 */

export interface KnowledgeFile {
  filename?: string | null;
  extracted_text?: string | null;
}

export interface KbChunk {
  file: number;
  filename: string;
  order: number;
  heading: string;
  text: string;
  /** Kind of chunk: section prose, a Q&A pair or a block of CSV rows. */
  kind: 'section' | 'qa' | 'rows';
}

export interface KbSelection {
  text: string;
  mode: 'whole' | 'retrieved' | 'empty';
  chunks: Array<{ filename: string; heading: string; score: number }>;
}

const TARGET_CHUNK = 700;
const MAX_CHUNK = 1200;

const STOPWORDS = new Set(
  (
    'about above after again against also because been before being below between both could does doing during each from further have having here hers herself himself into itself just more most myself only other ours over same should some such than that their theirs them then there these they this those through under until very what when where which while whom will with would your yours yourself please thanks thank hello regards dear best kind sent from wrote the and for are but not you all any can had her was one our out has his how its may new now see two way who did get let say she too use'
  ).split(' ')
);

function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es') && /(ss|sh|ch|x)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'+.-]*[\p{L}\p{N}+]|[\p{L}\p{N}]{2,}/gu) || [];
  const out: string[] = [];
  for (const raw of words) {
    const w = raw.replace(/'s$/, '');
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    // Keep short tokens only when they carry meaning (numbers, acronyms like "crm", "api", "soc2").
    if (w.length < 3 && !/\d/.test(w)) continue;
    out.push(stem(w));
  }
  return out;
}

const HEADING_RE = /^(#{1,6}\s+.+|[A-Z0-9][A-Z0-9 &/()'-]{3,60}:?|(?:\d+[.)]|[IVX]+\.)\s+[A-Z].{2,70}|[A-Z][^.!?]{2,70}:)$/;
const QUESTION_RE = /^(?:q(?:uestion)?\s*[:.)-]|\*\*q[:.]|faq\b)|\?\s*$/i;

function isHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 80) return false;
  if (/^#{1,6}\s/.test(t)) return true;
  if (/[.!?]$/.test(t) && !/:$/.test(t)) return false;
  return HEADING_RE.test(t);
}

function cleanHeading(line: string): string {
  return line.replace(/^#{1,6}\s+/, '').replace(/[:*_]+$/g, '').replace(/^\*\*|\*\*$/g, '').trim();
}

function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*|\n/g) || [text];
  const parts: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf.length + s.length > max && buf.trim()) {
      parts.push(buf.trim());
      buf = '';
    }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) parts.push(s.slice(i, i + max).trim());
      continue;
    }
    buf += s;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function looksLikeCsv(filename: string, text: string): boolean {
  if (/\.csv$/i.test(filename)) return true;
  const lines = text.split('\n').slice(0, 6).filter(Boolean);
  if (lines.length < 3) return false;
  const commas = lines.map((l) => (l.match(/,/g) || []).length);
  return commas[0] >= 2 && commas.every((c) => c === commas[0]);
}

/** Removes lines that repeat on many pages (PDF headers/footers, page numbers). */
function dropRepeatedLines(text: string): string {
  const lines = text.split('\n');
  if (lines.length < 40) return text;
  const counts = new Map<string, number>();
  for (const l of lines) {
    const k = l.trim();
    if (k && k.length < 80) counts.set(k, (counts.get(k) || 0) + 1);
  }
  return lines
    .filter((l) => {
      const k = l.trim();
      if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(k)) return false;
      return !(k && (counts.get(k) || 0) >= 5);
    })
    .join('\n');
}

export function chunkDocument(filename: string, rawText: string, fileIndex = 0): KbChunk[] {
  const text = dropRepeatedLines(String(rawText || '').replace(/\r\n?/g, '\n')).trim();
  if (!text) return [];
  const chunks: KbChunk[] = [];
  let order = 0;
  const push = (heading: string, body: string, kind: KbChunk['kind']) => {
    for (const part of splitLong(body.trim(), MAX_CHUNK)) {
      if (part) chunks.push({ file: fileIndex, filename, order: order++, heading, text: part, kind });
    }
  };

  if (looksLikeCsv(filename, text)) {
    const lines = text.split('\n').filter((l) => l.trim());
    const header = lines[0];
    let rows: string[] = [];
    let size = header.length;
    for (const row of lines.slice(1)) {
      if (size + row.length > TARGET_CHUNK && rows.length) {
        push(header, `${header}\n${rows.join('\n')}`, 'rows');
        rows = [];
        size = header.length;
      }
      rows.push(row);
      size += row.length + 1;
    }
    if (rows.length) push(header, `${header}\n${rows.join('\n')}`, 'rows');
    return chunks;
  }

  // Walk blocks (paragraphs), tracking the current heading; Q&A pairs stay together.
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  let heading = '';
  let buf = '';
  const flush = () => {
    if (buf.trim()) push(heading, buf, 'section');
    buf = '';
  };
  for (let i = 0; i < blocks.length; i++) {
    let block = blocks[i];
    const lines = block.split('\n');
    if (isHeading(lines[0])) {
      flush();
      heading = cleanHeading(lines[0]);
      block = lines.slice(1).join('\n').trim();
      if (!block) continue;
    }
    const firstLine = block.split('\n')[0].trim();
    if (QUESTION_RE.test(firstLine)) {
      flush();
      let qa = block;
      // A question on its own followed by its answer paragraph.
      if (block.split('\n').length === 1 && i + 1 < blocks.length && !QUESTION_RE.test(blocks[i + 1].split('\n')[0])) {
        qa += `\n${blocks[++i]}`;
      }
      push(heading, qa, 'qa');
      continue;
    }
    if (buf.length + block.length > TARGET_CHUNK && buf) flush();
    buf += (buf ? '\n\n' : '') + block;
  }
  flush();
  return chunks;
}

interface Index {
  chunks: KbChunk[];
  tf: Array<Map<string, number>>;
  len: number[];
  df: Map<string, number>;
  avgLen: number;
}

const INDEX_CACHE = new Map<string, Index>();
const INDEX_CACHE_MAX = 200;

function buildIndex(docs: Array<{ filename: string; text: string }>): Index {
  const key = createHash('sha1')
    .update(docs.map((d) => `${d.filename}\u0000${d.text}`).join('\u0001'))
    .digest('hex');
  const cached = INDEX_CACHE.get(key);
  if (cached) {
    INDEX_CACHE.delete(key);
    INDEX_CACHE.set(key, cached);
    return cached;
  }
  const chunks = docs.flatMap((d, i) => chunkDocument(d.filename, d.text, i));
  const tf: Array<Map<string, number>> = [];
  const len: number[] = [];
  const df = new Map<string, number>();
  for (const c of chunks) {
    const m = new Map<string, number>();
    // Heading words count double: they say what the section is about.
    const toks = [...tokenize(c.text), ...tokenize(c.heading), ...tokenize(c.heading)];
    for (const t of toks) m.set(t, (m.get(t) || 0) + 1);
    for (const t of m.keys()) df.set(t, (df.get(t) || 0) + 1);
    tf.push(m);
    len.push(toks.length);
  }
  const avgLen = len.reduce((a, b) => a + b, 0) / Math.max(1, len.length);
  const index = { chunks, tf, len, df, avgLen };
  INDEX_CACHE.set(key, index);
  if (INDEX_CACHE.size > INDEX_CACHE_MAX) INDEX_CACHE.delete(INDEX_CACHE.keys().next().value as string);
  return index;
}

export interface KbQuery {
  /** The prospect's latest message (weighted highest). */
  latest?: string;
  subject?: string;
  /** Earlier thread text (weighted low). */
  history?: string;
}

/**
 * Words prospects use interchangeably with what a knowledge base calls them.
 * Only the query is expanded (at 0.6 of the original weight), so a document
 * that uses the prospect's own word still ranks first.
 */
const SYNONYM_GROUPS: string[][] = [
  ['price', 'pricing', 'cost', 'costs', 'fee', 'fees', 'charge', 'quote', 'expensive', 'budget', 'rate', 'rates'],
  ['refund', 'refunds', 'reimburse', 'reimbursement', 'guarantee', 'chargeback'],
  ['cancel', 'cancellation', 'terminate', 'termination', 'churn'],
  ['contract', 'agreement', 'commitment', 'term', 'lock'],
  ['trial', 'pilot', 'demo', 'test'],
  ['integration', 'integrate', 'integrations', 'connect', 'connector', 'api', 'plugin', 'compatible', 'sync'],
  ['security', 'secure', 'gdpr', 'compliance', 'compliant', 'soc2', 'privacy', 'encryption', 'hipaa'],
  ['onboarding', 'onboard', 'setup', 'implementation', 'install', 'installation', 'migration'],
  ['discount', 'promotion', 'coupon', 'offer', 'deal'],
  ['support', 'help', 'helpdesk', 'assistance'],
  ['meeting', 'call', 'demo', 'chat'],
  ['customer', 'customers', 'client', 'clients', 'case', 'reference', 'testimonial'],
  ['invoice', 'billing', 'payment', 'pay'],
  ['shipping', 'delivery', 'ship', 'deliver'],
];
const SYNONYM_WEIGHT = 0.6;
const SYNONYMS: Map<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of SYNONYM_GROUPS) {
    const stems = Array.from(new Set(group.flatMap((g) => tokenize(g))));
    for (const s of stems) {
      const set = map.get(s) || new Set<string>();
      for (const o of stems) if (o !== s) set.add(o);
      map.set(s, set);
    }
  }
  return map;
})();

function expandSynonyms(weights: Map<string, number>): Map<string, number> {
  const out = new Map(weights);
  for (const [t, w] of weights) {
    for (const syn of SYNONYMS.get(t) || []) {
      if (!weights.has(syn)) out.set(syn, Math.max(out.get(syn) || 0, w * SYNONYM_WEIGHT));
    }
  }
  return out;
}

function queryWeights(q: KbQuery | string): Map<string, number> {
  const parts: Array<[string, number]> =
    typeof q === 'string' ? [[q, 1]] : [[q.latest || '', 1], [q.subject || '', 0.6], [q.history || '', 0.25]];
  const w = new Map<string, number>();
  for (const [text, weight] of parts) {
    const seen = new Set<string>();
    for (const t of tokenize(text)) {
      if (seen.has(t)) continue;
      seen.add(t);
      w.set(t, Math.max(w.get(t) || 0, weight));
    }
  }
  return expandSynonyms(w);
}

const OVERVIEW_HEADING = /\b(overview|about|company|summary|introduction|who we are|what we do|offer|services?)\b/i;

function bm25Scores(index: Index, weights: Map<string, number>): number[] {
  const N = index.chunks.length;
  const k1 = 1.2;
  const b = 0.75;
  return index.chunks.map((_, i) => {
    let s = 0;
    const m = index.tf[i];
    for (const [t, qw] of weights) {
      const f = m.get(t);
      if (!f) continue;
      const n = index.df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += qw * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * index.len[i]) / (index.avgLen || 1))));
    }
    return s;
  });
}

/**
 * Picks knowledge-base text for one reply.
 * - Whole knowledge base when it fits `wholeLimitChars` (stable order, cache friendly).
 * - Otherwise: an overview chunk plus the best BM25 matches within `budgetChars`,
 *   neighbours of a strong match included, all returned in document order.
 */
export function selectKnowledgeBase(
  files: KnowledgeFile[] | null | undefined,
  query: KbQuery | string,
  options: { budgetChars?: number; wholeLimitChars?: number; maxChunks?: number } = {}
): KbSelection {
  const budget = options.budgetChars ?? 6000;
  const wholeLimit = options.wholeLimitChars ?? 8000;
  const maxChunks = options.maxChunks ?? 10;
  const docs = (files || [])
    .map((f) => ({ filename: String(f.filename || 'document'), text: String(f.extracted_text || '').trim() }))
    .filter((d) => d.text);
  if (docs.length === 0) return { text: '', mode: 'empty', chunks: [] };

  const whole = docs.map((d) => `--- KB: ${d.filename} ---\n${d.text}`).join('\n\n');
  if (whole.length <= wholeLimit) {
    return { text: whole, mode: 'whole', chunks: docs.map((d) => ({ filename: d.filename, heading: '(whole)', score: 0 })) };
  }

  const index = buildIndex(docs);
  const scores = bm25Scores(index, queryWeights(query));
  const best = Math.max(0, ...scores);
  const picked = new Map<number, number>();
  let used = 0;
  const take = (i: number, score: number, reserve = false) => {
    if (picked.has(i) || picked.size >= maxChunks) return;
    const cost = index.chunks[i].text.length + index.chunks[i].heading.length + 8;
    if (used + cost > budget && !reserve) return;
    if (reserve && cost > Math.min(900, budget / 4)) return;
    picked.set(i, score);
    used += cost;
  };

  // Overview: the first chunk with an overview-like heading, else the first chunk of the first file.
  const overview = index.chunks.findIndex((c) => OVERVIEW_HEADING.test(c.heading));
  take(overview >= 0 ? overview : 0, 0, true);

  const ranked = scores
    .map((s, i) => [i, s] as const)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);
  for (const [i, s] of ranked) {
    // Ignore weak matches when there are strong ones; they cost tokens and add noise.
    if (s < best * 0.25) break;
    take(i, s);
    // A strong match often continues in the next chunk of the same section.
    const next = i + 1;
    if (s >= best * 0.7 && next < index.chunks.length) {
      const a = index.chunks[i];
      const nb = index.chunks[next];
      if (nb.file === a.file && nb.heading === a.heading) take(next, s * 0.5);
    }
  }

  const order = [...picked.keys()].sort((a, b) => a - b);
  const out: string[] = [];
  let lastFile = -1;
  let lastHeading = '\u0000';
  for (const i of order) {
    const c = index.chunks[i];
    if (c.file !== lastFile) {
      out.push(`--- KB: ${c.filename} (relevant excerpts) ---`);
      lastFile = c.file;
      lastHeading = '\u0000';
    }
    if (c.heading && c.heading !== lastHeading && c.kind !== 'rows') out.push(`## ${c.heading}`);
    lastHeading = c.heading;
    out.push(c.text);
  }
  return {
    text: out.join('\n\n'),
    mode: 'retrieved',
    chunks: order.map((i) => ({
      filename: index.chunks[i].filename,
      heading: index.chunks[i].heading || '(untitled)',
      score: Math.round((picked.get(i) || 0) * 100) / 100,
    })),
  };
}
