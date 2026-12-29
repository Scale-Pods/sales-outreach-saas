/**
 * A typed or AI-written plain-text reply as the HTML that is sent: paragraphs stay paragraphs and a
 * run of list lines becomes a real list, so Gmail and Outlook show the layout that was written.
 * The plain-text part of the mail is made back from this (html-to-text.ts).
 */
const escape = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    // [words](https://…), typed or written by the AI, arrives as linked words
    .replace(/\[([^\[\]\n]+)\]\((https?:\/\/[^\s()<>]+|mailto:[^\s()<>]+)\)/g, '<a href="$2">$1</a>');

const BULLET = /^\s*(?:[•‣◦]|[-*])\s+/;
const NUMBER = /^\s*\d{1,2}[.)]\s+/;

export function textToEmailHtml(text: string): string {
  const out: string[] = [];
  let plain: string[] = [];
  const paragraph = () => {
    if (plain.length) out.push(`<p>${plain.map(escape).join('<br/>')}</p>`);
    plain = [];
  };
  const rows = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < rows.length; i++) {
    const marker = [BULLET, NUMBER].find((m) => m.test(rows[i]));
    // one line that starts with a dash is not a list; numbers make one only from 1
    let end = i;
    while (marker && end < rows.length && marker.test(rows[end])) end++;
    if (marker && (end - i > 1 || /^\s*•/.test(rows[i])) && (marker === BULLET || /^\s*1[.)]/.test(rows[i]))) {
      paragraph();
      const tag = marker === BULLET ? 'ul' : 'ol';
      out.push(`<${tag}>${rows.slice(i, end).map((row) => `<li>${escape(row.replace(marker, ''))}</li>`).join('')}</${tag}>`);
      i = end - 1;
    } else if (rows[i].trim()) plain.push(rows[i]);
    else paragraph();
  }
  paragraph();
  return out.join('\n');
}
