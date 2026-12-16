import zlib from 'node:zlib';

/** Largest document.xml we will inflate. A 2 MB upload can't legitimately exceed this. */
const MAX_XML_BYTES = 8 * 1024 * 1024;

/**
 * Reads one file out of a zip archive (stored or deflated) using the central
 * directory. Zero dependencies; caps the inflated size so a zip bomb fails fast.
 */
export function readZipEntry(buf: Buffer, entryName: string, maxBytes = MAX_XML_BYTES): Buffer | null {
  // End of central directory: signature 0x06054b50, within the last 64 KB + 22 bytes.
  const minEocd = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== entryName) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) return null;
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (data.length !== compSize) return null;
    if (method === 0) return data.length > maxBytes ? null : Buffer.from(data);
    if (method !== 8) return null;
    try {
      return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });
    } catch {
      return null;
    }
  }
  return null;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
function safeChar(code: number): string {
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

/** Turns WordprocessingML into plain text. Headings become markdown "#" lines so the KB chunker sees sections; tables become "a | b" rows. */
export function docxXmlToText(xml: string): string {
  const noDeleted = xml.replace(/<w:(?:del|instrText|delText)\b[\s\S]*?<\/w:(?:del|instrText|delText)>/g, '');
  // Each table row becomes one paragraph "cell | cell" (cells hold their own paragraphs).
  const body = noDeleted.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (row) => {
    const cells = row.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    const line = cells
      .map((c) => paragraphsToText(c.replace(/<w:pStyle[^>]*>/g, '')).replace(/\s*\n+\s*/g, ' ').replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' } as Record<string, string>)[ch]))
      .join(' | ');
    return `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`;
  });
  return paragraphsToText(body);
}

function paragraphsToText(body: string): string {
  const paragraphs = body.split(/<\/w:p>/);
  const out: string[] = [];
  for (const para of paragraphs) {
    const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(para)?.[1] || '';
    const heading = /^(?:Heading|heading)\s?(\d)$/.exec(style) || (style === 'Title' ? ['', '1'] : null);
    let text = para
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
      .replace(/<[^>]+>/g, '');
    text = decodeXmlEntities(text).replace(/[ \t]+/g, ' ').trim();
    if (!text) continue;
    if (heading) text = `${'#'.repeat(Math.min(6, Number(heading[1]) || 1))} ${text}`;
    out.push(text);
  }
  return out.join('\n\n');
}

/** Plain text of a .docx file, or '' if it isn't a readable Word document. */
export function extractDocxText(buf: Buffer): string {
  const xml = readZipEntry(buf, 'word/document.xml');
  if (!xml) return '';
  return docxXmlToText(xml.toString('utf8'));
}
