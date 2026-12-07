import React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HELP_ARTICLES } from '@/lib/email/help-center';
import { ArrowLeft, BookOpen } from 'lucide-react';

export default async function HelpArticlePage(context: { params: Promise<{ slug: string }> }) {
  const params = await context.params;
  const article = HELP_ARTICLES.find((a) => a.slug === params.slug);
  if (!article) {
    notFound();
  }

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100">
      <header className="border-b border-[#27272A] bg-[#111113]">
        <div className="max-w-3xl mx-auto px-6 h-14 flex items-center justify-between">
          <Link
            href="/help"
            className="text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Collections
          </Link>
          <span className="text-[11px] text-zinc-500 font-mono">{article.collection}</span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-10 space-y-6">
        <div className="rounded-xl border border-[#27272A] bg-[#111113] p-6 sm:p-8 space-y-6">
          <div className="space-y-2 border-b border-[#27272A] pb-5">
            <div className="inline-flex items-center gap-1.5 text-xs text-blue-400 font-medium">
              <BookOpen className="w-3.5 h-3.5" />
              {article.collection}
            </div>
            <h1 className="text-xl font-semibold text-white tracking-tight">{article.title}</h1>
            <p className="text-sm text-zinc-400">{article.summary}</p>
          </div>

          <div className="space-y-6">
            {article.sections.map((sec, idx) => (
              <section key={idx} className="space-y-2">
                <h2 className="text-sm font-semibold text-white">{sec.heading}</h2>
                <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">{sec.body}</p>
                {sec.bullets && sec.bullets.length > 0 && (
                  <ul className="space-y-1.5 pl-4 pt-1">
                    {sec.bullets.map((b, bIdx) => (
                      <li key={bIdx} className="text-xs text-zinc-300 list-disc leading-relaxed">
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
