/**
 * One list of help guides (voice + email + WhatsApp) for the public /help center and the in-app
 * Help & support page, so both show and search the same articles.
 */
import { HELP_COLLECTIONS as EMAIL_COLLECTIONS, HELP_ARTICLES as EMAIL_ARTICLES, helpArticleBody } from '@/lib/email/help-center';
import { VOICE_HELP_ARTICLES } from '@/lib/ai/kb/voice-articles';
import { WHATSAPP_HELP_COLLECTIONS } from '@/lib/ai/kb/whatsapp-articles';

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
  ...WHATSAPP_HELP_COLLECTIONS.map(({ id, title, description }) => ({ id, title, description })),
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
  // the full text is searched too, so an error code finds its guide
  ...WHATSAPP_HELP_COLLECTIONS.flatMap((c) =>
    c.articles.map((a) => ({
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      keywords: a.tags,
      collection: c.title,
      collectionId: c.id,
      body: a.content_md,
    })),
  ),
];
