/**
 * One list of help guides (voice + email) for the public /help center and the in-app
 * Help & support page, so both show and search the same articles.
 */
import { HELP_COLLECTIONS as EMAIL_COLLECTIONS, HELP_ARTICLES as EMAIL_ARTICLES, helpArticleBody } from '@/lib/email/help-center';
import { VOICE_HELP_ARTICLES } from '@/lib/ai/kb/voice-articles';

export type HelpCatalogCollection = { id: string; title: string; description: string };
export type HelpCatalogArticle = {
  slug: string;
  title: string;
  summary: string;
  keywords: string[];
  collection: string;
  collectionId: string;
  body?: string;
};

export const HELP_CATALOG_COLLECTIONS: HelpCatalogCollection[] = [
  {
    id: 'voice_agents',
    title: 'Voice agents',
    description: 'Setting up Vapi and Twilio, building agents, calling campaigns and fixing call problems.',
  },
  ...EMAIL_COLLECTIONS,
];

export const HELP_CATALOG_ARTICLES: HelpCatalogArticle[] = [
  ...VOICE_HELP_ARTICLES.map((a) => ({
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    keywords: a.tags,
    collection: 'Voice agents',
    collectionId: 'voice_agents',
  })),
  ...EMAIL_ARTICLES.map((a) => ({
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    keywords: a.keywords,
    collection: a.collection,
    collectionId: a.collectionId,
    body: helpArticleBody(a),
  })),
];
