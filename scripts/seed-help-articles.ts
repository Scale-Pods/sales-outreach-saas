/**
 * Copies the voice knowledge base into Supabase (public.help_articles), where ScalePods AI and the
 * Help Center read it. Run: npx tsx --env-file=.env.local scripts/seed-help-articles.ts
 * Rows with the same slug are OVERWRITTEN, so edit the file (or don't re-run) if you changed them in Supabase.
 */
import { createClient } from '@supabase/supabase-js';
import { VOICE_HELP_ARTICLES } from '../lib/ai/kb/voice-articles';

async function main() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.');
  const rows = VOICE_HELP_ARTICLES.map(({ slug, title, category, summary, content_md, app_route, tags, is_published }) => ({
    slug, title, category, summary, content_md, app_route, tags, is_published, updated_at: new Date().toISOString(),
  }));
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { error } = await db.from('help_articles').upsert(rows, { onConflict: 'slug' });
  if (error) throw new Error(error.message);
  const { count } = await db.from('help_articles').select('slug', { count: 'exact', head: true });
  console.log(`Saved ${rows.length} articles. help_articles now holds ${count}.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
