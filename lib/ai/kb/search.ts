/**
 * Help Center Knowledge Base Search & DB Merge Engine (PR 2)
 *
 * - Merges bundled verified articles with published rows from `public.help_articles` (60s TTL cache).
 * - Rule: published DB row wins on matching `slug`; DB-only published slugs append cleanly;
 *   unpublished DB rows (`is_published === false`) NEVER leak.
 * - Lightweight BM25-style ranking with stopword removal, stemming, and B2B/ScalePods synonym expansion.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { BUNDLED_HELP_ARTICLES, type HelpKbArticle } from '@/lib/ai/kb/articles';

const KB_CACHE_TTL_MS = 60_000;

interface CachedDbArticles {
  fetchedAt: number;
  articles: HelpKbArticle[];
}

const KB_CACHE_GLOBAL_KEY = '__scalepods_ai_kb_db_cache_v1__';

function getDbCache(): CachedDbArticles | null {
  const g = globalThis as any;
  return (g[KB_CACHE_GLOBAL_KEY] as CachedDbArticles | undefined) || null;
}

function setDbCache(entry: CachedDbArticles | null): void {
  const g = globalThis as any;
  g[KB_CACHE_GLOBAL_KEY] = entry;
}

export function invalidateKbCache(): void {
  setDbCache(null);
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'can', 'could', 'did',
  'do', 'does', 'for', 'from', 'get', 'got', 'had', 'has', 'have', 'how', 'i',
  'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our',
  'please', 'should', 'so', 'that', 'the', 'their', 'them', 'there', 'these',
  'they', 'this', 'to', 'us', 'was', 'we', 'were', 'what', 'when', 'where',
  'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
  // filler people put around a question
  'help', 'need', 'urgent', 'panel', 'bhai', 'kaise', 'karu', 'hi', 'hello', 'question', 'scalepods', 'kindly', 'tell',
]);

/**
 * Domain synonym map expanding natural customer phrasing onto verified ScalePods terminology.
 */
const SYNONYM_MAP: Record<string, string[]> = {
  'didnt': ['deliverability', 'bounce', 'not received', 'spf', 'dkim', 'dmarc'],
  "didn't": ['deliverability', 'bounce', 'not received', 'spf', 'dkim', 'dmarc'],
  receive: ['not received', 'deliverability', 'bounce', 'inbox', 'spf', 'dkim'],
  received: ['not received', 'deliverability', 'bounce', 'inbox', 'spf', 'dkim'],
  arriving: ['not received', 'deliverability', 'bounce', 'pending'],
  arrive: ['not received', 'deliverability', 'bounce', 'pending'],
  missing: ['not received', 'deliverability', 'pending', 'bounce'],
  spam: ['deliverability', 'spf', 'dkim', 'dmarc', 'bounce', 'not in spam'],
  promotions: ['deliverability', 'cname', 'spf', 'dkim'],
  stuck: ['not received', 'pending', 'troubleshooting', 'schedule', 'window'],
  vapi: ['vapi', 'voice', 'twilio', 'credentials', 'setup'],
  voice: ['vapi', 'voice', 'twilio', 'credentials'],
  twilio: ['vapi', 'voice', 'twilio', 'credentials'],
  // voice calling: everyday words -> the words the articles use
  call: ['voice', 'campaign'],
  calling: ['voice', 'campaign'],
  interested: ['hot lead', 'analysis', 'alert'],
  notify: ['alert', 'analysis'],
  verified: ['trial', 'twilio'],
  ring: ['calling', 'answer', 'error'],
  ringing: ['calling', 'answer', 'error'],
  price: ['cost'],
  pricing: ['cost'],
  charge: ['cost', 'billing'],
  money: ['cost', 'credits'],
  recharge: ['credits', 'billing', 'auto reload'],
  script: ['prompt'],
  greeting: ['first message'],
  bot: ['agent'],
  assistant: ['agent'],
  language: ['voice'],
  hindi: ['language', 'voice'],
  pickup: ['answer rate', 'spam'],
  parallel: ['concurrency', 'lines'],
  simultaneous: ['concurrency', 'lines'],
  sheet: ['leads', 'upload', 'template'],
  excel: ['leads', 'upload', 'template'],
  recording: ['logs', 'transcript'],
  unsubscribe: ['unsubscribe', 'blocklist', 'rfc 8058', 'dnc', 'opt out'],
  opt: ['unsubscribe', 'blocklist', 'rfc 8058', 'dnc'],
  dnc: ['unsubscribe', 'blocklist', 'dnc'],
  suppression: ['unsubscribe', 'blocklist', 'stop_company_on_reply'],
  ooo: ['subsequences', 'ooo_resume', 'auto reply', 'stop_on_auto_reply'],
  autoreply: ['stop_on_auto_reply', 'ooo_resume', 'subsequences'],
  bounce: ['bounce', 'hard', 'soft', 'smtp', 'auto pause', 'deliverability'],
  bouncing: ['bounce', 'hard', 'soft', 'smtp', 'auto pause'],
  ndr: ['bounce', 'smtp', '5.1.1', 'invalid_recipient'],
  mpp: ['apple_mpp_proxy', 'open rate', 'tracking'],
  apple: ['apple_mpp_proxy', 'open rate'],
  oauth: ['google oauth', 'whitelist', 'admin_policy_enforced', 'email accounts'],
  whitelist: ['google oauth', 'admin', 'email accounts'],
  smtp: ['smtp', 'imap', 'app password', 'email accounts'],
  imap: ['smtp', 'imap', 'app password', 'email accounts'],
  warmup: ['slow ramp', 'daily_send_limit', 'email accounts'],
  ramp: ['slow ramp', 'daily_send_limit'],
  credit: ['ai credits', 'billing', 'allowance', 'free chat'],
  credits: ['ai credits', 'billing', 'allowance', 'free chat'],
  billing: ['ai credits', 'billing', 'plans'],
  apollo: ['lead discovery', 'waterfall', 'apollo', 'hunter'],
  hunter: ['lead discovery', 'waterfall', 'hunter'],
  pdl: ['lead discovery', 'waterfall'],
  unibox: ['unibox', 'reply agent', 'crm', 'internal notes'],
  copilot: ['ai credits', 'reply agent', 'unibox'],
  dialnexa: ['dialnexa'],
  indian: ['india', 'dialnexa'],
  dubai: ['uae', 'maqsam'],
  emirates: ['uae', 'maqsam'],
  abu: ['uae', 'maqsam'],
  maqsam: ['maqsam'],
  listen: ['preview', 'sample', 'audio', 'play'],
  hear: ['preview', 'sample', 'audio', 'play'],
  scheduler: ['schedule', 'calling days', 'hours'],
  erase: ['reset', 'danger zone', 'fresh'],
  wipe: ['reset', 'danger zone', 'fresh'],
  switch: ['change answers', 'which setup', 'provider'],
  limit: ['daily_limit', 'daily_send_limit', 'credits', 'free chat'],
  limits: ['daily_limit', 'daily_send_limit', 'credits', 'free chat'],
};

const PHRASE_EXPANSIONS: Array<{ pattern: RegExp; tokens: string[] }> = [
  {
    pattern: /didn['’]?t receive|not receiving|not arriving|not in spam|missing email/i,
    tokens: ['email', 'not', 'received', 'troubleshooting', 'deliverability', 'bounce', 'spf', 'dkim', 'dmarc'],
  },
  {
    pattern: /how to setup|set up|connect vapi|voice agent/i,
    tokens: ['vapi', 'voice', 'twilio', 'credentials', 'setup', 'guide'],
  },
  {
    pattern: /opt[- ]?out|one[- ]?click unsubscribe|stop emailing/i,
    tokens: ['unsubscribe', 'rfc', '8058', 'blocklist', 'dnc'],
  },
  {
    pattern: /out of office|auto[- ]?reply/i,
    tokens: ['ooo', 'ooo_resume', 'stop_on_auto_reply', 'subsequences'],
  },
];

/**
 * WhatsApp guides share many everyday words with the email and voice ones ("campaign", "template",
 * "limit"), so they lead only when the question, or the screen it was asked from, is about WhatsApp.
 */
const WHATSAPP_SIGNAL = /whats\s?app|\bwaba\b|\bmeta\b|\b13[0-9]{4}\b|quality rating|messaging limit|24[\s-]?hour window|(marketing|utility|authentication) templates?/i;
const OTHER_CHANNEL_SIGNAL = /e-?mail|gmail|outlook|smtp|imap|inbox|\bspf\b|dkim|voice|vapi|twilio|maqsam|dialnexa|\bcalls?\b|calling/i;
const WHATSAPP_SYNONYMS: Record<string, string[]> = {
  otp: ['code', 'verify'],
  banned: ['restricted', 'disabled'],
  ban: ['restricted', 'disabled'],
  reject: ['rejected', 'rejection'],
  rejected: ['rejection'],
  approve: ['approval'],
  approved: ['approval'],
  fail: ['failed', 'error'],
  failing: ['failed', 'error'],
  price: ['cost', 'billing'],
  cost: ['billing'],
  chatbot: ['ai', 'reply'],
  bot: ['ai', 'reply'],
};

export function stemToken(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) return w.slice(0, -1);
  return w;
}

export function tokenizeWithSynonyms(text: string, expandSynonyms = true): string[] {
  const rawWords = String(text || '')
    .toLowerCase()
    .replace(/[`*_#()[\]{}<>:.,!?/\\|+"']/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const tokens: string[] = [];
  const seen = new Set<string>();
  // a question about Dialnexa or Maqsam must not be pulled toward the Vapi / Twilio articles by their synonyms
  // nor a WhatsApp question ("number not verified" is not about Twilio)
  const otherProvider = /dialnexa|maqsam|whats\s?app|\bmeta\b/i.test(String(text || ''));
  const VAPI_FAMILY = new Set(['vapi', 'voice', 'twilio', 'credentials']);

  const pushToken = (t: string) => {
    const clean = t.trim().toLowerCase();
    if (!clean || clean.length < 2 || STOPWORDS.has(clean)) return;
    const stemmed = stemToken(clean);
    if (stemmed && !seen.has(stemmed)) {
      seen.add(stemmed);
      tokens.push(stemmed);
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      tokens.push(clean);
    }
  };

  for (const w of rawWords) {
    if (STOPWORDS.has(w)) continue;
    pushToken(w);
    if (expandSynonyms && !(otherProvider && VAPI_FAMILY.has(w))) {
      const syns = SYNONYM_MAP[w] || SYNONYM_MAP[stemToken(w)];
      if (syns) {
        for (const s of syns) {
          for (const part of s.split(/\s+/)) pushToken(part);
        }
      }
    }
  }

  if (expandSynonyms) {
    for (const rule of PHRASE_EXPANSIONS) {
      if (rule.pattern.test(text)) {
        for (const t of rule.tokens) if (!(otherProvider && VAPI_FAMILY.has(t))) pushToken(t);
      }
    }
  }

  return tokens;
}

export interface DbHelpArticleInput {
  slug: string;
  title: string;
  category: string;
  summary: string;
  content_md: string;
  app_route?: string | null;
  tags?: string[] | null;
  is_published: boolean;
  updated_at?: string | null;
}

/**
 * Pure merge rule for unit testing and runtime execution:
 * - Published DB rows override bundled rows on matching `slug`.
 * - DB-only published rows append cleanly.
 * - Unpublished DB rows (`is_published === false`) are strictly omitted and never leak.
 */
export function mergeBundledAndDbArticles(
  bundled: HelpKbArticle[],
  dbRows: DbHelpArticleInput[]
): HelpKbArticle[] {
  const bySlug = new Map<string, HelpKbArticle>();
  for (const b of bundled) {
    if (b.is_published) {
      bySlug.set(b.slug, { ...b, source: 'bundled' });
    }
  }

  for (const row of dbRows || []) {
    if (!row || row.is_published !== true || !row.slug) continue;
    bySlug.set(row.slug, {
      slug: row.slug,
      title: row.title,
      category: row.category,
      summary: row.summary,
      content_md: row.content_md,
      app_route: row.app_route || '/dashboard/email',
      tags: Array.isArray(row.tags) ? row.tags : [],
      is_published: true,
      source: 'database',
      updated_at: row.updated_at || undefined,
    });
  }

  return Array.from(bySlug.values());
}

async function fetchPublishedDbArticles(supabase?: SupabaseClient): Promise<HelpKbArticle[]> {
  const cached = getDbCache();
  if (cached && Date.now() - cached.fetchedAt < KB_CACHE_TTL_MS) {
    return cached.articles;
  }

  try {
    const client = supabase || createAdminClient();
    const { data, error } = await client
      .from('help_articles')
      .select('slug, title, category, summary, content_md, app_route, tags, is_published, updated_at')
      .eq('is_published', true);

    if (error || !Array.isArray(data)) {
      return [];
    }

    const published = (data as DbHelpArticleInput[])
      .filter((r) => r.is_published === true && Boolean(r.slug))
      .map((r) => ({
        slug: r.slug,
        title: r.title,
        category: r.category,
        summary: r.summary,
        content_md: r.content_md,
        app_route: r.app_route || '/dashboard/email',
        tags: Array.isArray(r.tags) ? r.tags : [],
        is_published: true,
        source: 'database' as const,
        updated_at: r.updated_at || undefined,
      }));

    setDbCache({ fetchedAt: Date.now(), articles: published });
    return published;
  } catch {
    return [];
  }
}

export interface SearchKbOptions {
  category?: string | null;
  limit?: number;
  supabase?: SupabaseClient;
  dbRowsOverride?: DbHelpArticleInput[];
  skipDb?: boolean;
  /** where the person is asking from: that section's guides lead unless the question names another channel */
  preferCategory?: 'whatsapp' | null;
}

export async function getAllPublishedHelpArticles(
  opts?: Pick<SearchKbOptions, 'supabase' | 'dbRowsOverride' | 'skipDb'>
): Promise<HelpKbArticle[]> {
  if (opts?.dbRowsOverride) {
    return mergeBundledAndDbArticles(BUNDLED_HELP_ARTICLES, opts.dbRowsOverride);
  }
  if (opts?.skipDb) {
    return mergeBundledAndDbArticles(BUNDLED_HELP_ARTICLES, []);
  }
  const dbArticles = await fetchPublishedDbArticles(opts?.supabase);
  return mergeBundledAndDbArticles(BUNDLED_HELP_ARTICLES, dbArticles);
}

export async function getHelpArticleBySlug(
  slug: string,
  opts?: Pick<SearchKbOptions, 'supabase' | 'dbRowsOverride' | 'skipDb'>
): Promise<HelpKbArticle | null> {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) return null;
  const all = await getAllPublishedHelpArticles(opts);
  return all.find((a) => a.slug.toLowerCase() === cleanSlug) || null;
}

export interface KbSearchResult {
  article: HelpKbArticle;
  score: number;
}

/**
 * BM25-inspired ranking across title, tags, summary, category, and body content
 * with stopword removal, stemming, and ScalePods synonym expansion.
 */
export async function searchHelpCenterKb(
  query: string,
  opts?: SearchKbOptions
): Promise<HelpKbArticle[]> {
  const limit = Math.max(1, Math.min(20, opts?.limit ?? 4));
  const categoryFilter = opts?.category ? String(opts.category).trim().toLowerCase() : null;
  const allArticles = await getAllPublishedHelpArticles(opts);
  const pool = categoryFilter
    ? allArticles.filter((a) => a.category.toLowerCase() === categoryFilter)
    : allArticles;

  // "in the voice panel" / "voice: ..." only say where the user is; they must not pull in articles about the word "voice"
  const trimmedQuery = String(query || '')
    .trim()
    .toLowerCase()
    .replace(/\b(in|on|of|from)\s+(the\s+)?voice\s+(panel|section|dashboard|page)\b/g, ' ')
    .replace(/^voice\s*:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmedQuery) {
    return pool.slice(0, limit);
  }

  const otherChannel = OTHER_CHANNEL_SIGNAL.test(trimmedQuery);
  const whatsApp = WHATSAPP_SIGNAL.test(trimmedQuery) || (opts?.preferCategory === 'whatsapp' && !otherChannel);
  // the everyday-word list is about email and voice: on a WhatsApp-only question it pulls in their guides
  const queryTerms = tokenizeWithSynonyms(trimmedQuery, !(whatsApp && !otherChannel));
  if (whatsApp) {
    for (const word of trimmedQuery.split(/[^a-z0-9_]+/)) {
      for (const extra of WHATSAPP_SYNONYMS[word] || []) {
        const t = stemToken(extra);
        if (!queryTerms.includes(t)) queryTerms.push(t);
      }
    }
  }
  if (queryTerms.length === 0) {
    return pool.slice(0, limit);
  }

  const docTokenSets = pool.map((art) => {
    const titleTokens = tokenizeWithSynonyms(art.title, false);
    const tagTokens = tokenizeWithSynonyms(art.tags.join(' '), false);
    const summaryTokens = tokenizeWithSynonyms(art.summary, false);
    const bodyTokens = tokenizeWithSynonyms(art.content_md, false);
    const catTokens = tokenizeWithSynonyms(art.category.replace(/_/g, ' '), false);
    const allDocTerms = new Set([
      ...titleTokens,
      ...tagTokens,
      ...summaryTokens,
      ...bodyTokens,
      ...catTokens,
    ]);
    return { art, titleTokens, tagTokens, summaryTokens, bodyTokens, catTokens, allDocTerms };
  });

  // how rare a word is, and how long a guide usually is, over a set of guides
  const statsOf = (docs: typeof docTokenSets) => ({
    N: docs.length || 1,
    df: new Map(queryTerms.map((term) => [term, docs.filter((d) => d.allDocTerms.has(term)).length])),
    avgBodyLen: docs.reduce((acc, d) => acc + Math.max(1, d.bodyTokens.length), 0) / (docs.length || 1),
  });
  const allStats = statsOf(docTokenSets);
  // on an email or voice question those guides are ranked among themselves, as if there were no WhatsApp ones
  const ownStats = whatsApp ? allStats : statsOf(docTokenSets.filter((d) => d.art.category !== 'whatsapp'));
  const k1 = 1.2;
  const b = 0.75;

  const countOccurrences = (arr: string[], term: string) => {
    let c = 0;
    for (const item of arr) {
      if (item === term) c++;
    }
    return c;
  };

  const scored: KbSearchResult[] = docTokenSets.map((d) => {
    let score = 0;
    const titleLower = d.art.title.toLowerCase();
    const summaryLower = d.art.summary.toLowerCase();

    if (titleLower.includes(trimmedQuery)) score += 14;
    if (d.art.slug.toLowerCase().includes(trimmedQuery)) score += 12;
    if (summaryLower.includes(trimmedQuery)) score += 6;

    const dl = Math.max(1, d.bodyTokens.length);
    const { N, df, avgBodyLen } = d.art.category === 'whatsapp' ? allStats : ownStats;
    for (const term of queryTerms) {
      const nqi = df.get(term) || 0;
      if (nqi === 0) continue;
      const idf = Math.log((N - nqi + 0.5) / (nqi + 0.5) + 1);

      const tfWeighted =
        countOccurrences(d.titleTokens, term) * 3.0 +
        countOccurrences(d.tagTokens, term) * 2.5 +
        countOccurrences(d.summaryTokens, term) * 1.5 +
        countOccurrences(d.catTokens, term) * 1.2 +
        countOccurrences(d.bodyTokens, term) * 1.0;

      if (tfWeighted > 0) {
        const bm25Term = (tfWeighted * (k1 + 1)) / (tfWeighted + k1 * (1 - b + b * (dl / avgBodyLen)));
        score += idf * bm25Term;
      }
    }

    if (d.art.category === 'whatsapp') score *= whatsApp ? 1.8 : 0.5;
    else if (whatsApp && !otherChannel) score *= 0.6;

    return { article: d.art, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, bRes) => bRes.score - a.score)
    .slice(0, limit)
    .map((s) => s.article);
}
