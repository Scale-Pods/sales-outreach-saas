'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Copy } from 'lucide-react';
import { sanitizeMarkdownHref } from '@/lib/ai/ui/markdown-safety';

interface SafeAiMarkdownProps {
  content: string;
  onNavigateInternal?: (route: string) => void;
}

function FencedCodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => {});
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div className="my-2 rounded-lg border border-white/[0.08] bg-[#09090B] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#101013] border-b border-white/[0.08]">
        <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code block"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] hover:border-white/20 text-[10px] text-zinc-300"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[11px] font-mono text-zinc-200 leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInlineTokens(
  text: string,
  navigateInternal: (href: string, tabTarget?: string) => void
): React.ReactNode[] {
  const pattern = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  const parts = String(text || '').split(pattern);

  return parts.map((tok, idx) => {
    if (!tok) return null;

    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, rawHref] = linkMatch;
      const check = sanitizeMarkdownHref(rawHref);

      if (!check.safe) {
        // Inert plain text for blocked/unsafe links
        return (
          <span key={idx} className="text-zinc-300 underline decoration-zinc-600/50 decoration-dotted">
            {label}
          </span>
        );
      }

      if (check.kind === 'tab' || check.kind === 'internal') {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => navigateInternal(check.href, check.tabTarget)}
            className="text-blue-400 hover:text-blue-300 underline underline-offset-2 font-medium inline text-left"
          >
            {label}
          </button>
        );
      }

      if (check.kind === 'help') {
        return (
          <Link
            key={idx}
            href={check.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-400 hover:text-blue-300 underline underline-offset-2 font-medium"
          >
            {label}
          </Link>
        );
      }

      return (
        <a
          key={idx}
          href={check.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
        >
          {label}
        </a>
      );
    }

    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-blue-300 font-mono text-[11px]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }

    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {renderInlineTokens(tok.slice(2, -2), navigateInternal)}
        </strong>
      );
    }

    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return (
        <em key={idx} className="italic text-zinc-200">
          {renderInlineTokens(tok.slice(1, -1), navigateInternal)}
        </em>
      );
    }

    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

/**
 * Pure React Markdown renderer with zero `dangerouslySetInnerHTML` and strict href sanitization.
 * Safe for both AI responses and DB-overridden Help Center Markdown articles.
 */
export function SafeAiMarkdown({ content, onNavigateInternal }: SafeAiMarkdownProps) {
  const router = useRouter();

  const navigateInternal = (href: string, tabTarget?: string) => {
    if (onNavigateInternal) {
      onNavigateInternal(href);
      return;
    }
    if (tabTarget && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('scalepods:navigate', { detail: { tab: tabTarget } }));
      return;
    }
    if (href.startsWith('/dashboard/email') && typeof window !== 'undefined') {
      try {
        const u = new URL(href, window.location.origin);
        const tab = u.searchParams.get('section') || u.searchParams.get('tab');
        if (window.location.pathname === '/dashboard/email' && tab) {
          window.dispatchEvent(new CustomEvent('scalepods:navigate', { detail: { tab } }));
        }
      } catch {}
    }
    router.push(href);
  };

  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code blocks
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      blocks.push(<FencedCodeBlock key={`code-${i}`} lang={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Markdown tables
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const parseRow = (r: string) =>
        r
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(tableLines[0]);
      const bodyRows = tableLines.slice(2).map(parseRow);

      blocks.push(
        <div key={`tbl-${i}`} className="my-2 overflow-x-auto rounded-lg border border-white/[0.08] bg-[#09090B]">
          <table className="w-full text-left text-[11px] min-w-[480px]">
            <thead className="bg-[#16161A] border-b border-white/[0.08] text-zinc-300">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-white/[0.02]">
                  {row.map((cell, cIdx) => {
                    const upper = cell.toUpperCase();
                    const isStatusBadge = ['PASS', 'WARN', 'BLOCKER'].includes(upper);
                    return (
                      <td key={cIdx} className="px-3 py-2 text-zinc-300 align-top">
                        {isStatusBadge ? (
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${
                              upper === 'PASS'
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : upper === 'WARN'
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                            }`}
                          >
                            {upper}
                          </span>
                        ) : (
                          renderInlineTokens(cell, navigateInternal)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Horizontal rules
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-2.5 border-white/[0.08]" />);
      i++;
      continue;
    }

    // Headings
    if (line.startsWith('#### ')) {
      blocks.push(
        <h5 key={`h4-${i}`} className="text-xs font-semibold text-white pt-1.5">
          {renderInlineTokens(line.slice(5), navigateInternal)}
        </h5>
      );
    } else if (line.startsWith('### ')) {
      blocks.push(
        <h4 key={`h3-${i}`} className="text-xs font-semibold text-white pt-2">
          {renderInlineTokens(line.slice(4), navigateInternal)}
        </h4>
      );
    } else if (line.startsWith('## ')) {
      blocks.push(
        <h3 key={`h2-${i}`} className="text-sm font-semibold text-white pt-2">
          {renderInlineTokens(line.slice(3), navigateInternal)}
        </h3>
      );
    } else if (line.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1-${i}`} className="text-sm font-bold text-white pt-2">
          {renderInlineTokens(line.slice(2), navigateInternal)}
        </h2>
      );
    } else if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-2 border-blue-500/40 pl-3 py-0.5 text-xs text-zinc-300 italic"
        >
          {renderInlineTokens(trimmed.slice(2), navigateInternal)}
        </blockquote>
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      blocks.push(
        <div key={`ul-${i}`} className="flex items-start gap-2 pl-2 text-xs text-zinc-300 leading-relaxed">
          <span className="text-zinc-500 mt-0.5 shrink-0">•</span>
          <span className="min-w-0 break-words">{renderInlineTokens(trimmed.slice(2), navigateInternal)}</span>
        </div>
      );
    } else if (/^\d+\.\s+/.test(trimmed)) {
      const m = trimmed.match(/^(\d+\.)\s+(.*)$/);
      blocks.push(
        <div key={`ol-${i}`} className="flex items-start gap-2 pl-1.5 text-xs text-zinc-300 leading-relaxed">
          <span className="text-blue-400 font-mono font-semibold shrink-0 tabular-nums">{m?.[1]}</span>
          <span className="min-w-0 break-words">{renderInlineTokens(m?.[2] || trimmed, navigateInternal)}</span>
        </div>
      );
    } else if (trimmed === '') {
      blocks.push(<div key={`sp-${i}`} className="h-1.5" />);
    } else {
      blocks.push(
        <p key={`p-${i}`} className="text-xs text-zinc-300 leading-relaxed break-words">
          {renderInlineTokens(line, navigateInternal)}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-1 min-w-0">{blocks}</div>;
}
