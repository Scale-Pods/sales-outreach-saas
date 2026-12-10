import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { safeApiError } from '@/lib/email/security';
import { getHelpArticleBySlug, searchHelpCenterKb } from '@/lib/ai/kb/search';
import { getDynamicKbCategories } from '@/lib/ai/core/registry';
import '@/lib/ai/plugins';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = enforceRateLimit({
      namespace: 'email_help_articles_read',
      limit: 60,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const { searchParams } = new URL(request.url);
    const slug = searchParams.get('slug');
    const q = searchParams.get('q') || '';
    const category = searchParams.get('category');
    const limitParam = Number(searchParams.get('limit') || 12);
    const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(20, Math.floor(limitParam))) : 12;

    if (slug && slug.trim()) {
      const article = await getHelpArticleBySlug(slug, { supabase });
      if (!article) {
        return NextResponse.json({ ok: false, error: 'Article not found' }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        article: {
          slug: article.slug,
          title: article.title,
          category: article.category,
          summary: article.summary,
          content_md: article.content_md,
          app_route: article.app_route,
          tags: article.tags,
          source: article.source || 'bundled',
          updated_at: article.updated_at || null,
        },
      });
    }

    const articles = await searchHelpCenterKb(q, {
      category,
      limit,
      supabase,
    });

    return NextResponse.json({
      ok: true,
      categories: getDynamicKbCategories('owner'),
      articles: articles.map((article) => ({
        slug: article.slug,
        title: article.title,
        category: article.category,
        summary: article.summary,
        content_md: article.content_md,
        app_route: article.app_route,
        tags: article.tags,
        source: article.source || 'bundled',
        updated_at: article.updated_at || null,
      })),
    });
  } catch (err) {
    return safeApiError(err, {
      service: 'email_help_articles',
      action: 'get_help_articles',
      fallbackMessage: 'Failed to load help articles',
      request,
    });
  }
}
