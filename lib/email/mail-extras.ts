/**
 * CC, BCC, files and forwarding for hand-written Unibox mail. Pure helpers (no database,
 * no network) so they can be tested on their own.
 */

export type OutgoingAttachment = { filename: string; content: Buffer; contentType?: string };

/** Vercel rejects requests over 4.5 MB, and base64 adds a third, so 3 MB of files is the ceiling. */
export const MAX_ATTACHMENT_TOTAL_BYTES = 3 * 1024 * 1024;
export const MAX_ATTACHMENT_COUNT = 10;
export const MAX_EXTRA_RECIPIENTS = 20;

const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/;

export class MailInputError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'MailInputError';
  }
}

export function isEmailAddress(value: string): boolean {
  return ADDRESS.test(value);
}

/**
 * Reads a list of addresses typed or copied from a header: "a@x.com, Bo <b@y.com>; c@z.com".
 * Returns bare lower-case addresses without repeats. Commas inside a quoted name don't split.
 */
export function parseAddressList(input: unknown): string[] {
  const raw = Array.isArray(input) ? input.join(',') : typeof input === 'string' ? input : '';
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  for (const ch of raw) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && (ch === ',' || ch === ';' || ch === '\n')) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  const out: string[] = [];
  for (const part of parts) {
    const angled = part.match(/<([^<>]*)>\s*$/);
    const addr = (angled ? angled[1] : part).trim().toLowerCase();
    if (addr && !out.includes(addr)) out.push(addr);
  }
  return out;
}

/** Parses and checks a CC/BCC/To box. Throws a readable error for a mistyped address. */
export function requireAddresses(input: unknown, label: string): string[] {
  const list = parseAddressList(input);
  const bad = list.find((a) => !isEmailAddress(a));
  if (bad) throw new MailInputError(`"${bad}" in ${label} is not a valid email address.`);
  if (list.length > MAX_EXTRA_RECIPIENTS) {
    throw new MailInputError(`Use at most ${MAX_EXTRA_RECIPIENTS} addresses in ${label}.`);
  }
  return list;
}

/** Decodes files sent by the browser as { name, type, data(base64) }, enforcing the limits. */
export function parseAttachments(input: unknown): OutgoingAttachment[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new MailInputError('Files were sent in an unreadable form.');
  if (input.length > MAX_ATTACHMENT_COUNT) {
    throw new MailInputError(`Attach at most ${MAX_ATTACHMENT_COUNT} files.`);
  }
  let total = 0;
  return input.map((item: any) => {
    const data = typeof item?.data === 'string' ? item.data : '';
    const content = Buffer.from(data, 'base64');
    if (!content.length) throw new MailInputError('One of the files is empty or could not be read.');
    total += content.length;
    if (total > MAX_ATTACHMENT_TOTAL_BYTES) throw new MailInputError('Files can be 3 MB in total at most.');
    return {
      filename: safeFileName(item?.name),
      content,
      contentType: safeContentType(item?.type),
    };
  });
}

export function safeFileName(name: unknown): string {
  const clean = String(name || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim()
    .slice(-150);
  return clean || 'attachment';
}

function safeContentType(type: unknown): string {
  const t = String(type || '').trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) ? t : 'application/octet-stream';
}

/**
 * Everyone else on the last message they sent us, for "Reply all": its sender plus its To and CC,
 * minus our own inboxes and whoever is already the main recipient.
 */
export function replyAllRecipients(opts: {
  to: string;
  originalFrom?: string[];
  originalTo?: string[];
  originalCc?: string[];
  ownAddresses: string[];
}): string[] {
  const skip = new Set([opts.to, ...opts.ownAddresses].map((a) => a.trim().toLowerCase()).filter(Boolean));
  const out: string[] = [];
  for (const a of [...(opts.originalFrom || []), ...(opts.originalTo || []), ...(opts.originalCc || [])]) {
    const addr = a.trim().toLowerCase();
    if (!isEmailAddress(addr) || skip.has(addr) || out.includes(addr)) continue;
    out.push(addr);
  }
  return out.slice(0, MAX_EXTRA_RECIPIENTS);
}

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function textToHtml(text: string): string {
  return `<p>${escapeHtml(text).replace(/\r?\n/g, '<br/>')}</p>`;
}

/**
 * Removes our own open pixel, unsubscribe link and click redirects from a quoted email, so that
 * someone it is forwarded to can't unsubscribe the lead or count as the lead opening it.
 */
export function stripTrackingFromQuoted(html: string): string {
  return String(html || '')
    .replace(/<img\b[^>]*\/api\/email\/t\/o\/[^>]*>/gi, '')
    .replace(/<a\b[^>]*href=(["'])[^"']*(?:unsubscribe|\/api\/email\/t\/c\/)[^"']*\1[^>]*>([\s\S]*?)<\/a>/gi, '$2')
    .replace(/https?:\/\/[^\s"'<>)]*(?:\/unsubscribe|\/api\/email\/t\/c\/)[^\s"'<>)]*/gi, '')
    .replace(/<(script|style|iframe|object|embed|form)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|form|meta|base|link)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

export function forwardSubject(subject: string | null | undefined): string {
  const s = String(subject || '').trim() || 'No subject';
  return /^fwd?:/i.test(s) ? s : `Fwd: ${s}`;
}

/** The note you typed, then the usual "Forwarded message" block with the original under it. */
export function buildForwardBody(opts: {
  note: string;
  original: { from: string; to: string; cc?: string; date: string; subject: string; html?: string | null; text?: string | null };
}): string {
  const o = opts.original;
  const rows = [
    ['From', o.from],
    ['Date', o.date],
    ['Subject', o.subject],
    ['To', o.to],
    ...(o.cc ? [['Cc', o.cc]] : []),
  ]
    .map(([k, v]) => `${k}: ${escapeHtml(v as string)}`)
    .join('<br/>');
  const quoted = o.html ? stripTrackingFromQuoted(o.html) : textToHtml(stripTrackingFromQuoted(o.text || ''));
  const note = opts.note.trim() ? textToHtml(opts.note.trim()) : '';
  return `${note}<p>---------- Forwarded message ----------<br/>${rows}</p>${quoted}`;
}
