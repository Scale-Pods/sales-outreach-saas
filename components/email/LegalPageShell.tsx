import React from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

interface LegalPageShellProps {
  title: string;
  subtitle: string;
  lastUpdated?: string;
  activePath: '/terms' | '/privacy' | '/refund-policy' | '/contact';
  children: React.ReactNode;
}

const NAV_LINKS: Array<{ href: '/terms' | '/privacy' | '/refund-policy' | '/contact'; label: string }> = [
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/refund-policy', label: 'Refund Policy' },
  { href: '/contact', label: 'Contact' },
];

export function LegalPageShell({
  title,
  subtitle,
  lastUpdated = 'December 4, 2026',
  activePath,
  children,
}: LegalPageShellProps) {
  return (
    <div className="min-h-screen bg-canvas text-fg flex flex-col">
      <header className="border-b border-tint/[0.08] bg-canvas sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-5 sm:px-6 h-14 flex items-center justify-between gap-3">
          <Link href="/dashboard/email" className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-surface-2 border border-tint/[0.1] flex items-center justify-center shrink-0 overflow-hidden">
              <img src="/brand/scalepods-icon.png" alt="ScalePods" width={20} height={20} loading="lazy" decoding="async" className="w-5 h-5 object-contain" />
            </div>
            <span className="text-xs sm:text-sm font-semibold text-fg tracking-tight truncate">
              ScalePods Sales Pod
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-4 text-xs">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={
                  activePath === item.href
                    ? 'text-fg font-medium'
                    : 'text-fg-3 hover:text-fg transition-colors'
                }
              >
                {item.label}
              </Link>
            ))}
            <Link href="/security" className="text-fg-3 hover:text-fg transition-colors">
              Security
            </Link>
          </nav>

          <Link
            href="/dashboard/email"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-xs text-fg transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-5 sm:px-6 py-10 space-y-6">
        <div className="space-y-2">
          <div className="text-[11px] font-mono uppercase tracking-wider text-brand">
            ScalePods Legal · sales.scalepods.tech
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-fg">{title}</h1>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
            <p>{subtitle}</p>
            <span className="font-mono text-[11px] text-fg-3 tabular-nums">
              Last updated: {lastUpdated}
            </span>
          </div>
        </div>

        <article className="rounded-xl bg-surface border border-tint/[0.08] p-6 sm:p-8 space-y-7 text-[13.5px] leading-relaxed text-fg-2">
          {children}
        </article>
      </main>

      <footer className="border-t border-tint/[0.08] bg-canvas">
        <div className="max-w-4xl mx-auto px-5 sm:px-6 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-fg-3">
          <div>© 2026 Scalepods LLP. All rights reserved.</div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link href="/terms" className="hover:text-fg transition-colors">
              Terms of Service
            </Link>
            <Link href="/privacy" className="hover:text-fg transition-colors">
              Privacy Policy
            </Link>
            <Link href="/refund-policy" className="hover:text-fg transition-colors">
              Refund Policy
            </Link>
            <Link href="/contact" className="hover:text-fg transition-colors">
              Contact Us
            </Link>
            <Link href="/security" className="hover:text-fg transition-colors">
              Security
            </Link>
            <Link href="/legal" className="hover:text-fg transition-colors">
              All policies
            </Link>
            <Link href="/privacy-center" className="hover:text-fg transition-colors">
              Privacy Center
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
