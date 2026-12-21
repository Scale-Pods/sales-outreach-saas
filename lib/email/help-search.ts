/**
 * Small, dependency-free ranking for help articles. Used by the /help page and
 * by the AI's help lookup so both find the same articles.
 *
 * - matches every word of the query, not the whole phrase
 * - knows a few everyday words for technical terms ("spam" finds DNS/deliverability)
 * - title > keywords > summary > collection > body
 * - an article must match most of the query words (filler like "going" is forgiven)
 */
export interface HelpSearchDoc {
  title: string;
  summary: string;
  keywords: string[];
  collection?: string;
  body?: string;
}

const SYNONYMS: Record<string, string[]> = {
  spam: ['deliverability', 'dns', 'spf', 'dkim', 'dmarc', 'inbox placement', 'bounce'],
  junk: ['spam', 'deliverability'],
  bounce: ['bounced', 'bounces', 'bounce guard', 'invalid'],
  reply: ['replies', 'unibox', 'copilot', 'reply agent'],
  replies: ['reply', 'unibox'],
  inbox: ['mailbox', 'email account', 'sending inbox', 'unibox'],
  mailbox: ['inbox', 'email account'],
  gmail: ['google', 'google workspace', 'app password'],
  outlook: ['microsoft', 'microsoft 365'],
  sequence: ['campaign', 'steps', 'follow-up', 'subsequence'],
  followup: ['follow-up', 'sequence', 'steps'],
  'follow-up': ['sequence', 'steps'],
  tracking: ['cname', 'open', 'click', 'tracking domain'],
  opens: ['open rate', 'tracking'],
  unsubscribe: ['opt-out', 'unsub', 'blocklist'],
  ooo: ['out of office', 'out-of-office', 'auto-reply'],
  autopilot: ['reply agent', 'auto reply', 'autoreply'],
  ai: ['copilot', 'reply agent', 'classifier'],
  pipeline: ['crm', 'deal', 'stage', 'forecast'],
  deal: ['crm', 'pipeline'],
  stats: ['reports', 'analytics', 'rate'],
  analytics: ['reports', 'rate'],
  limit: ['daily limit', 'quota', 'cap'],
  credits: ['quota', 'billing', 'verification'],
  verify: ['verification', 'valid', 'catch-all'],
  sending: ['send', 'dispatch'],
};

const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'is', 'my', 'how', 'do', 'i', 'and', 'or', 'with', 'why', 'what', 'are', 'it', 'can', 'does', 'going', 'get', 'getting', 'keep', 'keeps', 'into', 'me', 'our', 'we', 'when', 'where', 'which', 'this', 'that', 'there', 'email', 'emails', 'mail']);

export function tokenizeHelpQuery(query: string): string[] {
  const words = (query || '')
    .toLowerCase()
    .replace(/[^a-z0-9@.\- ]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.\-]+|[.\-]+$/g, ''))
    .filter((t) => t.length >= 2);
  const meaningful = words.filter((t) => !STOP.has(t));
  // A query made only of common words (e.g. "email") still searches for them.
  return meaningful.length > 0 ? meaningful : words;
}

function variants(term: string): string[] {
  const out = new Set<string>([term]);
  if (term.endsWith('s') && term.length > 3) out.add(term.slice(0, -1));
  for (const s of SYNONYMS[term] || []) out.add(s);
  return Array.from(out);
}

export function scoreHelpDoc(doc: HelpSearchDoc, query: string): number {
  const terms = tokenizeHelpQuery(query);
  if (terms.length === 0) return 0;
  const title = doc.title.toLowerCase();
  const summary = doc.summary.toLowerCase();
  const keywords = doc.keywords.map((k) => k.toLowerCase());
  const collection = (doc.collection || '').toLowerCase();
  const body = (doc.body || '').toLowerCase();
  const phrase = (query || '').toLowerCase().trim();

  let total = 0;
  let matched = 0;
  for (const term of terms) {
    let best = 0;
    for (const [i, v] of variants(term).entries()) {
      const weight = i === 0 ? 1 : 0.6; // the word itself beats a synonym
      let s = 0;
      if (title.includes(v)) s = Math.max(s, 6);
      if (keywords.some((k) => k === v)) s = Math.max(s, 5);
      else if (keywords.some((k) => k.includes(v))) s = Math.max(s, 4);
      if (summary.includes(v)) s = Math.max(s, 3);
      if (collection.includes(v)) s = Math.max(s, 2);
      if (body.includes(v)) s = Math.max(s, 1);
      best = Math.max(best, s * weight);
    }
    if (best > 0) matched += 1;
    total += best;
  }
  // Short queries must fully match; longer ones may miss one word in three.
  const needed = terms.length <= 2 ? terms.length : Math.ceil(terms.length * 0.66);
  if (matched < needed) return 0;
  total *= matched / terms.length;
  if (phrase.length > 3 && (title.includes(phrase) || summary.includes(phrase))) total += 5;
  return total;
}

export function rankHelpDocs<T extends HelpSearchDoc>(docs: T[], query: string, limit?: number): T[] {
  const ranked = docs
    .map((doc, idx) => ({ doc, idx, score: scoreHelpDoc(doc, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((x) => x.doc);
  return typeof limit === 'number' ? ranked.slice(0, limit) : ranked;
}
