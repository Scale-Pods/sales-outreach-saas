import React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HELP_ARTICLES } from '@/lib/email/help-center';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { getHelpArticleBySlug } from '@/lib/ai/kb/search';
import { WHATSAPP_HELP_COLLECTIONS } from '@/lib/ai/kb/whatsapp-articles';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';

export default async function HelpArticlePage(context: { params: Promise<{ slug: string }> }) {
  const params = await context.params;
  const article = HELP_ARTICLES.find((a) => a.slug === params.slug);
  // Guides not in the email list (voice agents and the rest) come from the knowledge base.
  if (!article) {
    const kb = await getHelpArticleBySlug(params.slug);
    if (!kb) notFound();
    const topic = WHATSAPP_HELP_COLLECTIONS.find((c) => c.articles.some((a) => a.slug === kb.slug));
    return (
      <div className="min-h-screen bg-canvas text-fg">
        <header className="border-b border-line bg-surface">
          <div className="max-w-3xl mx-auto px-6 h-14 flex items-center justify-between">
            <Link href="/help" className="text-xs font-medium text-fg-2 hover:text-fg inline-flex items-center gap-1.5">
              <ArrowLeft className="w-3.5 h-3.5" />
              All Collections
            </Link>
          </div>
        </header>
        <main className="max-w-3xl mx-auto px-6 py-10">
          <div className="rounded-xl border border-line bg-surface p-6 sm:p-8 space-y-5">
            <div className="space-y-2 border-b border-line pb-5">
              {topic && (
                <Link href={`/help#${topic.id}`} className="inline-flex items-center gap-1.5 text-xs text-brand font-medium">
                  <BookOpen className="w-3.5 h-3.5" />
                  {topic.title}
                </Link>
              )}
              <h1 className="text-xl font-semibold text-fg tracking-tight">{kb.title}</h1>
              <p className="text-sm text-fg-3">{kb.summary}</p>
            </div>
            <SafeAiMarkdown content={kb.content_md} />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-fg">
      <header className="border-b border-line bg-surface">
        <div className="max-w-3xl mx-auto px-6 h-14 flex items-center justify-between">
          <Link
            href="/help"
            className="text-xs font-medium text-fg-2 hover:text-fg inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Collections
          </Link>
          <span className="text-[11px] text-fg-3 font-mono">{article.collection}</span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-10 space-y-6">
        <div className="rounded-xl border border-line bg-surface p-6 sm:p-8 space-y-6">
          <div className="space-y-2 border-b border-line pb-5">
            <div className="inline-flex items-center gap-1.5 text-xs text-brand font-medium">
              <BookOpen className="w-3.5 h-3.5" />
              {article.collection}
            </div>
            <h1 className="text-xl font-semibold text-fg tracking-tight">{article.title}</h1>
            <p className="text-sm text-fg-3">{article.summary}</p>
          </div>

          <div className="space-y-6">
            {article.sections.map((sec, idx) => (
              <section key={idx} className="space-y-2">
                <h2 className="text-sm font-semibold text-fg">{sec.heading}</h2>
                <p className="text-xs sm:text-sm text-fg-2 leading-relaxed">{sec.body}</p>
                {sec.bullets && sec.bullets.length > 0 && (
                  <ul className="space-y-1.5 pl-4 pt-1">
                    {sec.bullets.map((b, bIdx) => (
                      <li key={bIdx} className="text-xs text-fg-2 list-disc leading-relaxed">
                        {b}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
