'use client';

import React, { useMemo, useState } from 'react';
import DOMPurify from 'isomorphic-dompurify';

const ALLOWED_TAGS = [
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'a',
  'ul',
  'ol',
  'li',
  'blockquote',
  'div',
  'span',
  'pre',
  'code',
  'h1',
  'h2',
  'h3',
  'h4',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'hr',
];

function splitQuotedPlainText(text: string): { main: string; quoted: string | null } {
  if (!text) return { main: '', quoted: null };
  const lines = text.split(/\r?\n/);
  const quoteIdx = lines.findIndex((line, idx) => {
    if (idx === 0) return false;
    const trimmed = line.trim();
    if (/^On .+ wrote:\s*$/i.test(trimmed)) return true;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed)) return true;
    if (trimmed.startsWith('>') && lines.slice(idx, idx + 2).every((l) => l.trim().startsWith('>'))) {
      return true;
    }
    return false;
  });
  if (quoteIdx === -1) return { main: text, quoted: null };
  const main = lines.slice(0, quoteIdx).join('\n').trimEnd();
  const quoted = lines.slice(quoteIdx).join('\n').trim();
  return { main: main || text, quoted: quoted || null };
}

// Our own unsubscribe address is the lead's: a teammate reading the thread must not be able to use it
const OWN_UNSUBSCRIBE_HREF = /\/api\/email\/unsubscribe/i;
const OWN_UNSUBSCRIBE_IN_TEXT = /(\s*\(?https?:\/\/[^\s()<>"]*\/api\/email\/unsubscribe\?token=[A-Za-z0-9._%-]+\)?)/i;
const SENT_AS_HTML = /<\/?[a-z][a-z0-9]*[\s/>]/i;

/** A plain email sent before the app kept its line breaks as HTML: shown as written, address hidden. */
function plainSentText(text: string): React.ReactNode[] {
  // the address sits in every second piece
  const parts = text.split(new RegExp(OWN_UNSUBSCRIBE_IN_TEXT, 'gi'));
  return parts.map((part, i) => {
    if (i % 2) return null;
    if (i === parts.length - 1) return part;
    const [, before = part, word, colon = ''] = part.match(/^([\s\S]*?)\b(unsubscribe)(:?)$/i) || [];
    return (
      <React.Fragment key={i}>
        {before}
        {!word && before && !/\s$/.test(before) ? ' ' : ''}
        <span className="underline underline-offset-2">{word || 'unsubscribe'}</span>
        {colon}
      </React.Fragment>
    );
  });
}

function sanitizeEmailHtml(rawHtml: string): string {
  return DOMPurify.sanitize(rawHtml.replace(/(<a\b[^>]*?)\shref=(["'])[^"']*\/api\/email\/unsubscribe[^"']*\2/gi, '$1 href="#unsubscribe"'), {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['href', 'target', 'rel', 'colspan', 'rowspan'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
  });
}

function renderDomNode(node: ChildNode, key: string): React.ReactNode {
  if (node.nodeType === 3) {
    return node.textContent;
  }
  if (node.nodeType !== 1) return null;

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const children = Array.from(el.childNodes).map((c, idx) => renderDomNode(c, `${key}-${idx}`));

  if (tag === 'br') return <br key={key} />;
  if (tag === 'hr') return <hr key={key} className="my-2 border-line" />;

  if (tag === 'a') {
    const rawHref = el.getAttribute('href') || '';
    if (rawHref === '#unsubscribe' || OWN_UNSUBSCRIBE_HREF.test(rawHref)) {
      return (
        <span key={key} className="underline underline-offset-2" title="The unsubscribe link works in the email they got">
          {children}
        </span>
      );
    }
    const safeHref = /^https?:\/\/|^mailto:/i.test(rawHref.trim()) ? rawHref.trim() : '#';
    return (
      <a
        key={key}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="text-brand underline underline-offset-2 break-all hover:opacity-85"
      >
        {children}
      </a>
    );
  }

  if (tag === 'blockquote') {
    return (
      <blockquote key={key} className="my-2 border-l-2 border-line pl-3 text-fg-3">
        {children}
      </blockquote>
    );
  }

  if (tag === 'ul') return <ul key={key} className="list-disc pl-5 my-1.5 space-y-0.5">{children}</ul>;
  if (tag === 'ol') return <ol key={key} className="list-decimal pl-5 my-1.5 space-y-0.5">{children}</ol>;
  if (tag === 'li') return <li key={key}>{children}</li>;
  if (tag === 'p') return <p key={key} className="my-1.5 leading-relaxed">{children}</p>;
  if (tag === 'pre') return <pre key={key} className="my-2 p-2.5 rounded-lg bg-surface-2 overflow-x-auto text-[11px] font-mono">{children}</pre>;
  if (tag === 'code') return <code key={key} className="px-1 py-0.5 rounded bg-surface-2 text-[11px] font-mono">{children}</code>;
  if (tag === 'b' || tag === 'strong') return <strong key={key} className="font-semibold text-fg">{children}</strong>;
  if (tag === 'i' || tag === 'em') return <em key={key}>{children}</em>;
  if (tag === 'u') return <u key={key}>{children}</u>;
  if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
    return <div key={key} className="font-semibold text-fg my-1.5">{children}</div>;
  }
  if (tag === 'table') return <table key={key} className="w-full max-w-full border-collapse my-1 text-xs">{children}</table>;
  if (tag === 'thead' || tag === 'tbody') return <React.Fragment key={key}>{children}</React.Fragment>;
  if (tag === 'tr') return <tr key={key}>{children}</tr>;
  if (tag === 'th' || tag === 'td') return <td key={key} className="py-0.5 px-1 align-top">{children}</td>;

  return <div key={key} className="leading-relaxed">{children}</div>;
}

export function UniboxMessageBody({
  bodyHtml,
  bodyText,
  direction,
}: {
  bodyHtml?: string | null;
  bodyText?: string | null;
  direction: 'inbound' | 'outbound' | string;
}) {
  const [showQuoted, setShowQuoted] = useState(false);
  // what we sent is shown as it went out; what came in starts as its plain words
  const [renderMode, setRenderMode] = useState<'clean' | 'html' | 'original'>(direction === 'outbound' ? 'html' : 'clean');
  const sentAsText = direction === 'outbound' && Boolean(bodyHtml) && !SENT_AS_HTML.test(bodyHtml || '');

  const hasReadableText = useMemo(() => {
    const t = (bodyText || '').trim();
    return t.length > 0 && !/^<!doctype\s+html/i.test(t) && !/^<html[\s>]/i.test(t);
  }, [bodyText]);

  const sanitizedHtml = useMemo(() => {
    if (!bodyHtml || sentAsText) return '';
    return sanitizeEmailHtml(bodyHtml);
  }, [bodyHtml, sentAsText]);

  const { main: mainText, quoted: quotedText } = useMemo(
    () => splitQuotedPlainText(bodyText || ''),
    [bodyText]
  );

  const parsedNodes = useMemo(() => {
    if (!sanitizedHtml || typeof DOMParser === 'undefined') return null;
    try {
      const doc = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
      return Array.from(doc.body.childNodes).map((n, idx) => renderDomNode(n, `n-${idx}`));
    } catch {
      return null;
    }
  }, [sanitizedHtml]);

  const originalSrcDoc = useMemo(() => {
    if (!sanitizedHtml) return '';
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:12px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.5;background:#ffffff;color:#111827;}</style></head><body>${sanitizedHtml}</body></html>`;
  }, [sanitizedHtml]);

  const textClass = direction === 'outbound' ? 'text-fg' : 'text-fg';
  const effectiveMode =
    renderMode === 'original' && sanitizedHtml
      ? 'original'
      : renderMode === 'html' && sanitizedHtml
      ? 'html'
      : hasReadableText
      ? 'clean'
      : sanitizedHtml
      ? 'html'
      : 'clean';

  return (
    <div className={`text-[14px] leading-[1.65] break-words ${textClass}`}>
      {sanitizedHtml && (
        <div className="flex items-center justify-end gap-2 mb-1.5">
          {hasReadableText && (
            <button
              type="button"
              onClick={() => setRenderMode((m) => (m === 'html' ? 'clean' : 'html'))}
              className="text-[10.5px] font-medium text-fg-3 hover:text-fg underline underline-offset-2"
            >
              {effectiveMode === 'html' ? 'Clean text' : 'Formatted HTML'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setRenderMode((m) => (m === 'original' ? 'clean' : 'original'))}
            className="text-[10.5px] font-medium text-fg-3 hover:text-fg underline underline-offset-2"
          >
            {effectiveMode === 'original' ? 'Back to dark view' : 'View original'}
          </button>
        </div>
      )}

      {effectiveMode === 'original' && sanitizedHtml ? (
        <iframe
          title="Original email content"
          srcDoc={originalSrcDoc}
          sandbox=""
          className="w-full h-[55vh] min-h-[220px] rounded-lg border border-line bg-white"
        />
      ) : effectiveMode === 'html' && parsedNodes && parsedNodes.length > 0 ? (
        <div className="space-y-1">{parsedNodes}</div>
      ) : (
        <div className="whitespace-pre-wrap">
          {sentAsText ? plainSentText(bodyHtml || '') : mainText || '(No text content)'}
        </div>
      )}

      {quotedText && !sentAsText && effectiveMode === 'clean' && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowQuoted((v) => !v)}
            className="px-2 py-0.5 rounded bg-surface-2 border border-line text-[10.5px] font-medium text-fg-3 hover:text-fg transition-colors"
          >
            {showQuoted ? 'Hide quoted text' : 'Show quoted text'}
          </button>
          {showQuoted && (
            <div className="mt-2 pl-3 border-l-2 border-line text-xs text-fg-3 whitespace-pre-wrap">
              {quotedText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
