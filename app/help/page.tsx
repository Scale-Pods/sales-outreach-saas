'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { HELP_COLLECTIONS as EMAIL_COLLECTIONS, HELP_ARTICLES as EMAIL_ARTICLES } from '@/lib/email/help-center';
import { VOICE_HELP_ARTICLES } from '@/lib/ai/kb/voice-articles';
import { Search, BookOpen, ChevronRight, ArrowLeft, Shield } from 'lucide-react';

const HELP_COLLECTIONS = [
  {
    id: 'voice_agents',
    title: 'Voice agents',
    description: 'Setting up Vapi and Twilio, building agents, calling campaigns and fixing call problems.',
  },
  ...EMAIL_COLLECTIONS,
];

const HELP_ARTICLES = [
  ...VOICE_HELP_ARTICLES.map((a) => ({
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    keywords: a.tags,
    collection: 'Voice agents',
    collectionId: 'voice_agents',
  })),
  ...EMAIL_ARTICLES,
];

export default function HelpCenterPage() {
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const filteredArticles = q
    ? HELP_ARTICLES.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.summary.toLowerCase().includes(q) ||
          a.keywords.some((k) => k.includes(q))
      )
    : HELP_ARTICLES;

  return (
    <div className="min-h-screen bg-canvas text-fg">
      {/* Top Banner */}
      <header className="border-b border-line bg-surface">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-surface-2 border border-tint/[0.1] flex items-center justify-center overflow-hidden">
              <img src="/brand/scalepods-icon.png" alt="ScalePods" className="w-6 h-6 object-contain" />
            </div>
            <span className="text-sm font-semibold text-fg">ScalePods Help Center</span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <Link href="/security" className="text-fg-3 hover:text-fg inline-flex items-center gap-1">
              <Shield className="w-3.5 h-3.5" />
              Trust Center
            </Link>
            <Link
              href="/dashboard/email"
              className="px-3 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-fg inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to App
            </Link>
          </div>
        </div>

        <div className="max-w-3xl mx-auto px-6 py-8 space-y-4">
          <h1 className="text-xl font-semibold text-fg tracking-tight">
            Documentation, Troubleshooting & Outbound Playbooks
          </h1>
          <div className="relative">
            <Search className="w-4 h-4 text-fg-3 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search for articles (e.g. Google Admin whitelist, 11-point diagnostics, CNAME, Spintax)..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-surface-2 border border-line text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-10 space-y-8">
        {q ? (
          <div className="space-y-3">
            <div className="text-xs text-fg-3">
              Search results for &quot;{query}&quot; ({filteredArticles.length})
            </div>
            {filteredArticles.length === 0 ? (
              <div className="p-8 rounded-xl border border-line bg-surface text-center text-xs text-fg-3">
                No matching help articles found.
              </div>
            ) : (
              <div className="divide-y divide-line rounded-xl border border-line bg-surface">
                {filteredArticles.map((art) => (
                  <Link
                    key={art.slug}
                    href={`/help/${art.slug}`}
                    className="p-4 flex items-center justify-between gap-4 hover:bg-surface-2 transition-colors"
                  >
                    <div>
                      <div className="text-xs font-medium text-brand">{art.collection}</div>
                      <div className="text-sm font-semibold text-fg mt-0.5">{art.title}</div>
                      <p className="text-xs text-fg-3 mt-1">{art.summary}</p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-fg-3 shrink-0" />
                  </Link>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {HELP_COLLECTIONS.map((col) => {
              const articles = HELP_ARTICLES.filter((a) => a.collectionId === col.id);
              return (
                <section
                  key={col.id}
                  className="rounded-xl border border-line bg-surface overflow-hidden"
                >
                  <div className="p-5 border-b border-line flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-brand shrink-0">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-semibold text-fg">{col.title}</h2>
                      <p className="text-xs text-fg-3 mt-0.5">{col.description}</p>
                    </div>
                  </div>
                  <div className="divide-y divide-line">
                    {articles.map((art) => (
                      <Link
                        key={art.slug}
                        href={`/help/${art.slug}`}
                        className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-surface-2 transition-colors"
                      >
                        <div>
                          <div className="text-xs font-medium text-fg">{art.title}</div>
                          <div className="text-[11px] text-fg-3 mt-0.5">{art.summary}</div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-fg-3 shrink-0" />
                      </Link>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
