/**
 * Text from knowledge-base files (PDF, Word, text, Markdown, CSV), shared by the email Reply Agent
 * and WhatsApp replies. Only text is kept: retrieval (lib/email/kb-retrieval.ts) picks the passages
 * each reply needs, so documents can be long without costing tokens on every message.
 */
import zlib from 'node:zlib';
import { extractDocxText } from '@/lib/email/docx-text';

export const KB_FILE_TYPES = ['txt', 'md', 'csv', 'pdf', 'docx'] as const;

/** Full PDF text via pdf.js (unpdf); keeps page breaks as paragraph breaks. */
export async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const { extractText } = await import('unpdf');
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: false });
    const joined = (text || []).map((page) => page.replace(/[ \t]+\n/g, '\n').trim()).join('\n\n').trim();
    if (joined.length >= 20) return joined;
  } catch (err: any) {
    console.warn('[kb] unpdf extraction failed, using fallback:', err?.message || err);
  }
  return extractPdfTextLightweight(buffer);
}

export function normalizeKbText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Lightweight zero-dependency PDF text extractor handling uncompressed and FlateDecode streams.
 */
function extractPdfTextLightweight(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const chunks: string[] = [];

  // Extract text operators from a decoded PDF content stream
  const extractFromStream = (content: string) => {
    const tjMatches = content.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g) || [];
    for (const m of tjMatches) {
      const inner = m.replace(/\)\s*Tj$/, '').slice(1);
      chunks.push(inner.replace(/\\([()\\])/g, '$1'));
    }
    const arrayMatches = content.match(/\[(.*?)\]\s*TJ/g) || [];
    for (const arr of arrayMatches) {
      const parts = arr.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
      const line = parts.map((p) => p.slice(1, -1).replace(/\\([()\\])/g, '$1')).join('');
      if (line) chunks.push(line);
    }
  };

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(streamBytes).toString('utf8');
      extractFromStream(inflated);
    } catch {
      extractFromStream(streamBytes.toString('utf8'));
    }
  }

  const joined = chunks.join(' ').replace(/\s+/g, ' ').trim();
  if (joined.length >= 20) return joined;

  // Fallback: extract printable ASCII runs if PDF uses non-standard encoding
  const asciiRuns = raw.match(/[A-Za-z0-9.,;:!?'"$%/@()\- ]{8,}/g) || [];
  return asciiRuns
    .filter((s) => !/^(endobj|endstream|stream|xref|trailer|obj)$/i.test(s.trim()))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}


/** Text of one uploaded file, or an error a person can act on. */
export async function extractKnowledgeText(filename: string, mimeType: string, buf: Buffer): Promise<{ text: string } | { error: string }> {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (!(KB_FILE_TYPES as readonly string[]).includes(ext)) {
    return { error: 'Use a .pdf, .docx (Word), .txt, .md or .csv file. Save an older .doc file as .docx first.' };
  }
  let text = '';
  if (ext === 'pdf' || mimeType === 'application/pdf') text = await extractPdfText(buf);
  else if (ext === 'docx') {
    text = extractDocxText(buf);
    if (!text) return { error: "We couldn't read text from this Word file. Save it again as .docx, or upload it as PDF." };
  } else text = buf.toString('utf8');
  const clean = normalizeKbText(text);
  return clean ? { text: clean } : { error: "We couldn't find readable text in this file." };
}
