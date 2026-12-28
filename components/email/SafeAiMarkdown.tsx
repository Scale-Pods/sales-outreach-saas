'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Info,
} from 'lucide-react';
import { sanitizeMarkdownHref } from '@/lib/ai/ui/markdown-safety';

interface SafeAiMarkdownProps {
  content: string;
  onNavigateInternal?: (route: string) => void;
}

const ROUTE_LABELS: Record<string, string> = {
  '/dashboard': 'Open Dashboard',
  '/dashboard/email': 'Open Email Accounts',
  '/dashboard/email?tab=fleet': 'Open Email Accounts',
  '/dashboard/email?tab=campaigns': 'Open Email Campaigns',
  '/dashboard/email?tab=leads': 'Open Master Leads',
  '/dashboard/email?tab=unibox': 'Open Unibox',
  '/dashboard/email?tab=crm': 'Open Sales CRM',
  '/dashboard/email?tab=reports': 'Open Reports',
  '/dashboard/email?tab=agents': 'Open AI Agents',
  '/dashboard/email?tab=ai-settings': 'Open AI Copilot Settings',
  '/dashboard/copilot': 'Open AI Copilot Settings',
  '/dashboard/outreach': 'Open Outreach',
  '/dashboard/email?tab=settings': 'Open Email Settings',
  '/dashboard/leads': 'Open Leads',
  '/dashboard/leads/discover': 'Open Lead Discovery',
  '/dashboard/voice': 'Open Voice',
  '/dashboard/voice/campaigns': 'Open Voice Campaigns',
  '/dashboard/voice/setup': 'Open Voice Studio',
  '/dashboard/whatsapp': 'Open WhatsApp',
  '/dashboard/whatsapp/analytics': 'Open WhatsApp Analytics',
  '/dashboard/whatsapp/campaigns': 'Open WhatsApp Campaigns',
  '/dashboard/whatsapp/messages': 'Open WhatsApp Conversations',
  '/dashboard/whatsapp/settings': 'Open WhatsApp Settings',
  '/dashboard/credentials': 'Open Credentials',
  '/dashboard/billing': 'Open Billing',
  '/dashboard/crm': 'Open Sales CRM',
  '/dashboard/settings': 'Open Settings',
};

function labelForInternalRoute(route: string): string {
  const clean = route.trim();
  if (ROUTE_LABELS[clean]) return ROUTE_LABELS[clean];
  if (clean.startsWith('/dashboard/email')) {
    const tabMatch = clean.match(/[?&]tab=([a-z0-9_-]+)/i);
    if (tabMatch) {
      const tab = tabMatch[1].toLowerCase();
      if (tab === 'fleet') return 'Open Email Accounts';
      if (tab === 'campaigns') return 'Open Email Campaigns';
      if (tab === 'leads') return 'Open Master Leads';
      if (tab === 'unibox') return 'Open Unibox';
      if (tab === 'crm') return 'Open Sales CRM';
      return `Open Email ${tab.charAt(0).toUpperCase() + tab.slice(1)}`;
    }
    return 'Open Email';
  }
  if (clean.startsWith('/dashboard/')) {
    const seg = clean.replace('/dashboard/', '').split(/[/?#]/)[0];
    if (seg) return `Open ${seg.charAt(0).toUpperCase() + seg.slice(1)}`;
  }
  return 'Open Page';
}

function CopyableInlineValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <span className="group/copy inline-flex items-center gap-1 font-mono text-[12.5px] text-fg-2 break-all">
      <span>{value}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          navigator.clipboard?.writeText(value).catch(() => {});
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        }}
        aria-label={`Copy ${value}`}
        title="Copy"
        className="opacity-0 group-hover/copy:opacity-100 focus:opacity-100 p-0.5 rounded text-fg-3 hover:text-fg transition-opacity shrink-0"
      >
        {copied ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
      </button>
    </span>
  );
}

function InternalRouteButton({
  href,
  label,
  onClick,
}: {
  href: string;
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 mx-0.5 rounded-lg bg-surface-2 border border-line hover:border-brand/50 text-[12px] font-medium text-fg hover:text-brand transition-colors align-baseline"
    >
      <Compass className="w-3 h-3 text-brand shrink-0" />
      <span>{label || labelForInternalRoute(href)}</span>
      <ArrowRight className="w-3 h-3 text-fg-3 shrink-0" />
    </button>
  );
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
    <div className="my-2.5 rounded-xl border border-line bg-canvas overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-surface-2 border-b border-line">
        <span className="text-[11px] font-mono lowercase tracking-wide text-fg-3">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code block"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface border border-line hover:border-line-strong text-[11px] text-fg-2 hover:text-fg transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-success" />
              <span className="text-success">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[12px] font-mono text-fg leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function CopyableTableCell({
  rawText,
  navigateInternal,
}: {
  rawText: string;
  navigateInternal: (href: string, tabTarget?: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const clean = rawText.replace(/`/g, '').trim();
  const shouldShowCopy =
    clean.length >= 3 &&
    (/^(v=spf1|v=DMARC1|v=DKIM1|CNAME|TXT|MX|A|AAAA|smtp\.|imap\.|@|_dmarc|.*\.[a-z]{2,})/i.test(
      clean
    ) ||
      clean.includes('=') ||
      clean.includes('.'));

  return (
    <td className="group/cell px-3 py-2 text-fg-2 align-top">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-words">{renderInlineTokens(rawText, navigateInternal)}</span>
        {shouldShowCopy && (
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(clean).catch(() => {});
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            }}
            aria-label={`Copy ${clean}`}
            title="Copy value"
            className="opacity-0 group-hover/cell:opacity-100 focus:opacity-100 p-1 rounded bg-surface-2 border border-line text-fg-3 hover:text-fg transition-opacity shrink-0"
          >
            {copied ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
          </button>
        )}
      </div>
    </td>
  );
}

function MarkdownTable({
  headers,
  rows,
  navigateInternal,
}: {
  headers: string[];
  rows: string[][];
  navigateInternal: (href: string, tabTarget?: string) => void;
}) {
  const [copiedAll, setCopiedAll] = useState(false);

  const handleCopyAll = () => {
    const tsv = [
      headers.join('\t'),
      ...rows.map((r) => headers.map((_, i) => (r[i] ?? '').replace(/`/g, '')).join('\t')),
    ].join('\n');
    navigator.clipboard?.writeText(tsv).catch(() => {});
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 1400);
  };

  return (
    <div className="my-3 w-full rounded-xl border border-line bg-canvas overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-surface-2 border-b border-line">
        <span className="text-[11px] font-medium text-fg-3 tabular-nums">
          {rows.length} {rows.length === 1 ? 'row' : 'rows'}
        </span>
        <button
          type="button"
          onClick={handleCopyAll}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface border border-line hover:border-line-strong text-[11px] text-fg-2 hover:text-fg transition-colors"
        >
          {copiedAll ? (
            <>
              <Check className="w-3 h-3 text-success" />
              <span className="text-success">Copied all</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy all</span>
            </>
          )}
        </button>
      </div>
      <div className="w-full overflow-x-auto">
        <table className="w-full text-left border-collapse text-[12.5px] tabular-nums">
          <thead className="sticky top-0 bg-surface-2/80 border-b border-line">
            <tr>
              {headers.map((h, hIdx) => (
                <th key={hIdx} className="px-3 py-2 font-semibold text-fg-2 whitespace-nowrap">
                  {renderInlineTokens(h, navigateInternal)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-surface-2/50 transition-colors">
                {headers.map((_, cIdx) => (
                  <CopyableTableCell
                    key={cIdx}
                    rawText={row[cIdx] ?? ''}
                    navigateInternal={navigateInternal}
                  />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function renderInlineTokens(
  text: string,
  navigateInternal: (href: string, tabTarget?: string) => void
): React.ReactNode[] {
  const pattern =
    /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\{\{[a-zA-Z0-9_]+\}\}|\/dashboard(?:\/[a-zA-Z0-9_-]+)*(?:\?[a-zA-Z0-9_=&-]+)?|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  const parts = String(text || '').split(pattern);

  return parts.map((tok, idx) => {
    if (!tok) return null;

    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, rawHref] = linkMatch;
      const check = sanitizeMarkdownHref(rawHref);

      if (!check.safe) {
        return (
          <span key={idx} className="text-fg-2 underline decoration-fg-4/50 decoration-dotted">
            {label}
          </span>
        );
      }

      if (check.kind === 'tab' || check.kind === 'internal') {
        const cleanLabel = label.startsWith('/dashboard') ? labelForInternalRoute(check.href) : label;
        return (
          <InternalRouteButton
            key={idx}
            href={check.href}
            label={cleanLabel}
            onClick={() => navigateInternal(check.href, check.tabTarget)}
          />
        );
      }

      return (
        <Link
          key={idx}
          href={check.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand hover:underline underline-offset-2 font-medium inline-flex items-center gap-0.5"
        >
          <span>{label}</span>
          <ArrowUpRight className="w-3 h-3 inline shrink-0" />
        </Link>
      );
    }

    // Backticked internal route -> clickable button instead of code pill
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      const inner = tok.slice(1, -1).trim();
      if (inner.startsWith('/dashboard')) {
        const check = sanitizeMarkdownHref(inner);
        if (check.safe && (check.kind === 'internal' || check.kind === 'tab')) {
          return (
            <InternalRouteButton
              key={idx}
              href={check.href}
              onClick={() => navigateInternal(check.href, check.tabTarget)}
            />
          );
        }
      }
      if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(inner)) {
        return <CopyableInlineValue key={idx} value={inner} />;
      }
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded-md bg-surface-3/70 border border-line font-mono text-[12px] text-fg break-words"
        >
          {inner}
        </code>
      );
    }

    // Plain internal route -> clickable button
    if (tok.startsWith('/dashboard')) {
      const check = sanitizeMarkdownHref(tok);
      if (check.safe && (check.kind === 'internal' || check.kind === 'tab')) {
        return (
          <InternalRouteButton
            key={idx}
            href={check.href}
            onClick={() => navigateInternal(check.href, check.tabTarget)}
          />
        );
      }
    }

    // Plain email address -> light mono + hover copy
    if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(tok)) {
      return <CopyableInlineValue key={idx} value={tok} />;
    }

    if (tok.startsWith('{{') && tok.endsWith('}}')) {
      return (
        <span
          key={idx}
          className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md bg-surface-3/70 border border-line font-mono text-[12px] text-fg-2 leading-none align-baseline"
        >
          {tok}
        </span>
      );
    }

    if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-fg">
          {renderInlineTokens(tok.slice(2, -2), navigateInternal)}
        </strong>
      );
    }

    if (tok.startsWith('*') && tok.endsWith('*') && tok.length >= 2) {
      return (
        <em key={idx} className="italic text-fg-2">
          {tok.slice(1, -1)}
        </em>
      );
    }

    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

interface ParsedStatusItem {
  name: string;
  detail: string;
  tone: 'success' | 'warning' | 'danger';
  actionLabel?: string;
  actionRoute?: string;
}

function tryParseStatusLine(rawLine: string): ParsedStatusItem | null {
  const line = rawLine.trim().replace(/^[-*•]\s+/, '');
  const match = line.match(/^`?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})`?\s*(?:→|->|—|-|:)\s*(.+)$/);
  if (!match) return null;

  const name = match[1];
  const detail = match[2].trim();
  const lower = detail.toLowerCase();

  let tone: ParsedStatusItem['tone'] = 'success';
  let actionLabel = 'View';
  let actionRoute = '/dashboard/email?tab=fleet';

  if (/needs?\s+reconnect|expired|revoked|disconnected|failed|error|paused/i.test(lower)) {
    tone = 'danger';
    actionLabel = /reconnect|expired|auth/i.test(lower) ? 'Reconnect' : 'Fix';
  } else if (/warning|limit|warmup|throttl|pending|attention/i.test(lower)) {
    tone = 'warning';
    actionLabel = 'Inspect';
  }

  return { name, detail, tone, actionLabel, actionRoute };
}

function renderCallout(
  kind: 'note' | 'warning' | 'tip' | 'success' | 'danger',
  lines: string[],
  key: string,
  navigateInternal: (href: string, tabTarget?: string) => void
) {
  const styles = {
    note: {
      wrap: 'bg-brand/5 border-line border-l-2 border-l-brand text-fg',
      icon: <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />,
    },
    warning: {
      wrap: 'bg-warning/10 border-transparent border-l-2 border-l-warning text-fg',
      icon: <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />,
    },
    danger: {
      wrap: 'bg-danger/10 border-transparent border-l-2 border-l-danger text-fg',
      icon: <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />,
    },
    tip: {
      wrap: 'bg-brand/5 border-line border-l-2 border-l-brand text-fg',
      icon: <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />,
    },
    success: {
      wrap: 'bg-success/10 border-transparent border-l-2 border-l-success text-fg',
      icon: <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />,
    },
  }[kind];

  return (
    <div key={key} className={`my-3 rounded-xl border px-3.5 py-2.5 flex items-start gap-2.5 ${styles.wrap}`}>
      {styles.icon}
      <div className="min-w-0 space-y-1 text-[13.5px] leading-[1.6] text-left">
        {lines.map((l, idx) => (
          <p key={idx} className="break-words">
            {renderInlineTokens(l, navigateInternal)}
          </p>
        ))}
      </div>
    </div>
  );
}

function renderMarkdownBlocks(
  segment: string,
  navigateInternal: (href: string, tabTarget?: string) => void,
  segKey: number
): React.ReactNode[] {
  const lines = segment.split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`${segKey}-hr-${i}`} className="my-3 border-line" />);
      i++;
      continue;
    }

    // Callout / Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      let calloutKind: 'note' | 'warning' | 'tip' | 'success' | 'danger' | null = null;
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        let stripped = lines[i].trim().replace(/^>\s?/, '');
        const tagMatch = stripped.match(/^\[!(NOTE|WARNING|CAUTION|IMPORTANT|TIP|SUCCESS|ERROR|DANGER)\]\s*(.*)$/i);
        if (tagMatch && quoteLines.length === 0) {
          const tag = tagMatch[1].toUpperCase();
          calloutKind =
            tag === 'ERROR' || tag === 'DANGER'
              ? 'danger'
              : tag === 'WARNING' || tag === 'CAUTION' || tag === 'IMPORTANT'
              ? 'warning'
              : tag === 'SUCCESS'
              ? 'success'
              : tag === 'TIP'
              ? 'tip'
              : 'note';
          stripped = tagMatch[2] || '';
        }
        if (stripped) quoteLines.push(stripped);
        i++;
      }
      if (calloutKind) {
        nodes.push(renderCallout(calloutKind, quoteLines, `${segKey}-co-${i}`, navigateInternal));
      } else {
        const joined = quoteLines.join(' ').toLowerCase();
        const inferred =
          /needs?\s+reconnect|expired|error|failed/.test(joined)
            ? 'danger'
            : /daily limit|warning|caution|things you need to know/.test(joined)
            ? 'warning'
            : null;
        if (inferred) {
          nodes.push(renderCallout(inferred, quoteLines, `${segKey}-co-${i}`, navigateInternal));
        } else {
          nodes.push(
            <blockquote
              key={`${segKey}-bq-${i}`}
              className="my-2.5 pl-3 border-l-2 border-brand/50 text-fg-2 text-[13.5px] leading-[1.6] space-y-1 text-left"
            >
              {quoteLines.map((ql, qIdx) => (
                <p key={qIdx}>{renderInlineTokens(ql, navigateInternal)}</p>
              ))}
            </blockquote>
          );
        }
      }
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'text-[16px] font-semibold text-fg mt-3.5 mb-1.5 tracking-tight'
          : level === 2
          ? 'text-[15px] font-semibold text-fg mt-3 mb-1.5 tracking-tight'
          : 'text-[13.5px] font-semibold text-fg mt-2.5 mb-1';
      nodes.push(
        <div key={`${segKey}-h-${i}`} className={`${cls} text-left`}>
          {renderInlineTokens(text, navigateInternal)}
        </div>
      );
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      nodes.push(
        <MarkdownTable
          key={`${segKey}-tbl-${i}`}
          headers={headers}
          rows={rows}
          navigateInternal={navigateInternal}
        />
      );
      continue;
    }

    // Structured Account / Inbox status list (e.g. "- naveen@scalepods.tech -> Needs reconnect")
    if (tryParseStatusLine(trimmed)) {
      const statusItems: ParsedStatusItem[] = [];
      while (i < lines.length) {
        const parsed = tryParseStatusLine(lines[i]);
        if (!parsed) break;
        statusItems.push(parsed);
        i++;
      }
      nodes.push(
        <div key={`${segKey}-st-${i}`} className="my-2.5 rounded-xl border border-line bg-surface-2/60 divide-y divide-line overflow-hidden">
          {statusItems.map((item, idx) => {
            const dotCls =
              item.tone === 'danger'
                ? 'bg-danger'
                : item.tone === 'warning'
                ? 'bg-warning'
                : 'bg-success';
            return (
              <div
                key={`${item.name}-${idx}`}
                className="px-3 py-2 flex items-center justify-between gap-3 text-[12.5px]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dotCls}`} />
                  <div className="min-w-0">
                    <div className="font-mono text-fg font-medium truncate">{item.name}</div>
                    <div className="text-[11.5px] text-fg-3 truncate">{item.detail}</div>
                  </div>
                </div>
                {item.actionRoute && (
                  <button
                    type="button"
                    onClick={() => navigateInternal(item.actionRoute!)}
                    className="h-7 px-2.5 rounded-lg bg-surface border border-line hover:border-brand/40 text-[11.5px] font-medium text-fg hover:text-brand transition-colors shrink-0"
                  >
                    {item.actionLabel}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      nodes.push(
        <ul key={`${segKey}-ul-${i}`} className="my-2 space-y-1.5 text-left pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-[14px] leading-[1.6] text-fg">
              <span className="mt-[9px] w-1.5 h-1.5 rounded-full bg-fg-3 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{renderInlineTokens(item, navigateInternal)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (supports nested sub-bullets cleanly with matching hierarchy)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Array<{ num: string; text: string; subItems: string[] }> = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        const m = curTrim.match(/^(\d+)\.\s+(.+)$/);
        if (m) {
          items.push({ num: m[1], text: m[2], subItems: [] });
          i++;
          continue;
        }
        if (/^\s+[-*•]\s+/.test(cur) && items.length > 0) {
          items[items.length - 1].subItems.push(curTrim.replace(/^[-*•]\s+/, ''));
          i++;
          continue;
        }
        break;
      }
      nodes.push(
        <ol key={`${segKey}-ol-${i}`} className="my-2 space-y-2 text-left pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="space-y-1">
              <div className="flex items-start gap-2.5 text-[14px] leading-[1.6] text-fg">
                <span className="mt-0.5 min-w-[20px] text-[12px] font-semibold tabular-nums text-fg-3 shrink-0">
                  {item.num}.
                </span>
                <span className="min-w-0 flex-1 break-words">{renderInlineTokens(item.text, navigateInternal)}</span>
              </div>
              {item.subItems.length > 0 && (
                <ul className="pl-7 space-y-1">
                  {item.subItems.map((sub, sIdx) => (
                    <li key={sIdx} className="flex items-start gap-2 text-[13.5px] leading-[1.55] text-fg-2">
                      <span className="mt-[9px] w-1.5 h-1.5 rounded-full border border-fg-3 shrink-0" />
                      <span className="min-w-0 flex-1 break-words">{renderInlineTokens(sub, navigateInternal)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Distinct "Learn more" row when a standalone line is a Help Center link
    const standaloneHelpMatch = trimmed.match(/^(?:Learn more:\s*)?\[([^\]]+)\]\((\/help[^)]*)\)$/i);
    if (standaloneHelpMatch) {
      const [, label, href] = standaloneHelpMatch;
      const check = sanitizeMarkdownHref(href);
      if (check.safe) {
        nodes.push(
          <Link
            key={`${segKey}-learn-${i}`}
            href={check.href}
            target="_blank"
            rel="noopener noreferrer"
            className="my-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-2 border border-line hover:border-brand/40 text-[13px] text-fg transition-colors group"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <BookOpen className="w-4 h-4 text-brand shrink-0" />
              <span className="font-medium truncate">Learn more: {label}</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-fg-3 group-hover:text-brand shrink-0" />
          </Link>
        );
        i++;
        continue;
      }
    }

    // Paragraph (or subtle left-border callout for inline warning/error caveats)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>\s?|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim()) &&
      !tryParseStatusLine(lines[i]) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const paraText = paraLines.join(' ');
    if (/^(?:⚠️|Warning:|Important:|Daily limit reached)/i.test(paraText)) {
      nodes.push(renderCallout('warning', [paraText], `${segKey}-pw-${i}`, navigateInternal));
    } else {
      nodes.push(
        <p key={`${segKey}-p-${i}`} className="text-[14px] leading-[1.6] text-fg text-left break-words">
          {renderInlineTokens(paraText, navigateInternal)}
        </p>
      );
    }
  }

  return nodes;
}

export const SafeAiMarkdown = React.memo(function SafeAiMarkdown({
  content,
  onNavigateInternal,
}: SafeAiMarkdownProps) {
  const router = useRouter();

  const navigateInternal = (href: string, tabTarget?: string) => {
    if (onNavigateInternal) {
      onNavigateInternal(href);
      return;
    }
    if (tabTarget && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('scalepods:email-tab', { detail: { tab: tabTarget } }));
    }
    router.push(href);
  };

  const segments = String(content || '').split(/(```[a-zA-Z0-9_-]*\n[\s\S]*?```)/g);

  return (
    <div className="w-full space-y-2 text-[14px] text-fg leading-[1.6] text-left font-sans tabular-nums select-text">
      {segments.map((seg, idx) => {
        if (!seg) return null;
        const fenceMatch = seg.match(/^```([a-zA-Z0-9_-]*)\n([\s\S]*?)```$/);
        if (fenceMatch) {
          return (
            <FencedCodeBlock
              key={`fence-${idx}`}
              lang={fenceMatch[1] || 'code'}
              code={fenceMatch[2].replace(/\n$/, '')}
            />
          );
        }
        return (
          <React.Fragment key={`seg-${idx}`}>
            {renderMarkdownBlocks(seg, navigateInternal, idx)}
          </React.Fragment>
        );
      })}
    </div>
  );
});
