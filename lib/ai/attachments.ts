/**
 * The files ScalePods AI accepts, and how each one reaches the model: pictures as they are, everything
 * else as text. The storage bucket takes only a short list of types, so a PDF, Word or Excel file is
 * stored as the text read out of it.
 */
import { extractDocxText, readZipEntry } from '@/lib/email/docx-text';

export type AttachmentKind = 'image' | 'document' | 'audio';
export type AttachmentFormat = 'image' | 'text' | 'pdf' | 'docx' | 'xlsx' | 'audio';

export const MAX_DOCUMENT_CHARS = 64_000;

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const TEXT_MIME: Record<string, string> = { txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json' };
const AUDIO_MIME: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', webm: 'audio/webm', m4a: 'audio/mp4', mp4: 'audio/mp4', ogg: 'audio/webm' };

const extOf = (name: string) => (name.toLowerCase().split('.').pop() || '').trim();

export function classifyUpload(mime: string, fileName: string): { kind: AttachmentKind; format: AttachmentFormat; storageMime: string } | null {
  const m = (mime || '').toLowerCase().split(';')[0].trim();
  const ext = extOf(fileName);
  const imageMime = IMAGE_MIME[ext] || Object.values(IMAGE_MIME).find((v) => v === m);
  // the name decides first: browsers call a CSV "application/vnd.ms-excel" and a .md file nothing at all
  if (ext === 'pdf' || m === 'application/pdf') return { kind: 'document', format: 'pdf', storageMime: 'text/plain' };
  if (ext === 'docx') return { kind: 'document', format: 'docx', storageMime: 'text/plain' };
  if (ext === 'xlsx') return { kind: 'document', format: 'xlsx', storageMime: 'text/plain' };
  if (TEXT_MIME[ext]) return { kind: 'document', format: 'text', storageMime: TEXT_MIME[ext] };
  if (imageMime) return { kind: 'image', format: 'image', storageMime: imageMime };
  if (m.startsWith('audio/') || AUDIO_MIME[ext]) return { kind: 'audio', format: 'audio', storageMime: AUDIO_MIME[ext] || (Object.values(AUDIO_MIME).includes(m) ? m : 'audio/webm') };
  if (['text/plain', 'text/markdown', 'text/csv', 'application/json'].includes(m)) return { kind: 'document', format: 'text', storageMime: m };
  if (m === 'application/csv') return { kind: 'document', format: 'text', storageMime: 'text/csv' };
  return null;
}

/** An Excel workbook as CSV-like rows, one block per sheet. */
async function xlsxText(bytes: Buffer): Promise<string> {
  // a zip that inflates to something huge is refused before the spreadsheet library opens it
  if (!readZipEntry(bytes, 'xl/workbook.xml')) return '';
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as any);
  const out: string[] = [];
  let size = 0;
  for (const sheet of wb.worksheets) {
    out.push(`# Sheet: ${sheet.name}`);
    sheet.eachRow((row) => {
      if (size > MAX_DOCUMENT_CHARS) return;
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => cells.push(String(cell.text ?? '').replace(/\s+/g, ' ')));
      const line = cells.join(', ');
      size += line.length;
      out.push(line);
    });
  }
  return out.join('\n');
}

/** The words in a document; '' when there are none to read (a scanned PDF, a damaged file). */
export async function extractAttachmentText(format: AttachmentFormat, bytes: Buffer): Promise<string> {
  try {
    let text = '';
    if (format === 'text') text = bytes.toString('utf8');
    else if (format === 'pdf') {
      const { extractPdfText } = await import('@/lib/email/kb-extract');
      text = await extractPdfText(bytes);
    } else if (format === 'docx') text = extractDocxText(bytes);
    else if (format === 'xlsx') text = await xlsxText(bytes);
    return text.replace(/\u0000/g, '').trim().slice(0, MAX_DOCUMENT_CHARS);
  } catch (e) {
    console.warn(`[ai/attachments] could not read a ${format} file:`, (e as Error)?.message);
    return '';
  }
}
