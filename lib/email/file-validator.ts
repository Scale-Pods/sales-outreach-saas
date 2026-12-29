/**
 * Shared File Validation & Magic-Byte Anti-Spoofing Inspector (Client + Server Safe)
 *
 * Inspects leading bytes, ZIP container entries, OLE2 markers, and text binary ratios BEFORE parsing
 * so renamed PDFs, images, DOCX/PPTX/ZIP archives, executables, and corrupted files fail cleanly
 * with explicit, actionable error messages instead of generic parse crashes.
 */

export const MAX_IMPORT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

export const SUPPORTED_IMPORT_EXTENSIONS = [
  'csv',
  'tsv',
  'txt',
  'xlsx',
  'xls',
  'ods',
  'json',
] as const;

export type SupportedImportExtension = (typeof SUPPORTED_IMPORT_EXTENSIONS)[number];

export interface FileValidationResult {
  valid: boolean;
  detectedFormat?: SupportedImportExtension;
  encoding?: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';
  decodedText?: string;
  byteLength: number;
  detectedBinaryType?: string;
  error?: string;
}

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function getExtension(filename: string): string {
  const clean = (filename || '').trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1) : '';
}

function startsWithBytes(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return '';
  let s = '';
  for (let i = 0; i < length; i++) {
    s += String.fromCharCode(bytes[offset + i]);
  }
  return s;
}

function detectDisguisedBinarySignature(bytes: Uint8Array): { type: string; label: string } | null {
  // PDF: %PDF-
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { type: 'pdf', label: 'a PDF document' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { type: 'png', label: 'a PNG image' };
  }
  // JPEG: FF D8 FF
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { type: 'jpeg', label: 'a JPEG image' };
  }
  // GIF: GIF87a / GIF89a
  if (startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38])) {
    return { type: 'gif', label: 'a GIF image' };
  }
  // WebP: RIFF....WEBP
  if (startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && asciiAt(bytes, 8, 4) === 'WEBP') {
    return { type: 'webp', label: 'a WebP image' };
  }
  // MP4 / MOV: ftyp at offset 4
  if (asciiAt(bytes, 4, 4) === 'ftyp') {
    return { type: 'mp4', label: 'an MP4/MOV video file' };
  }
  // Windows EXE/DLL: MZ
  if (startsWithBytes(bytes, [0x4d, 0x5a])) {
    return { type: 'exe', label: 'a Windows executable/DLL (MZ)' };
  }
  // ELF: 7F 45 4C 46
  if (startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    return { type: 'elf', label: 'a Linux ELF binary' };
  }
  // Mach-O: FEEDFACE, FEEDFACF, CEFAEDFE, CFFAEdFE, CAFEBABE
  if (
    startsWithBytes(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(bytes, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return { type: 'macho', label: 'a macOS Mach-O executable' };
  }
  // GZIP: 1F 8B
  if (startsWithBytes(bytes, [0x1f, 0x8b])) {
    return { type: 'gzip', label: 'a GZIP compressed archive' };
  }
  // RAR: Rar!\x1a\x07
  if (startsWithBytes(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    return { type: 'rar', label: 'a RAR archive' };
  }
  // 7z: 37 7A BC AF 27 1C
  if (startsWithBytes(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { type: '7z', label: 'a 7-Zip archive' };
  }
  // SQLite: "SQLite format 3\0"
  if (asciiAt(bytes, 0, 15) === 'SQLite format 3') {
    return { type: 'sqlite', label: 'a SQLite database file' };
  }

  return null;
}

/**
 * Extracts filenames stored inside ZIP Local File Headers (PK\x03\x04) and Central Directory (PK\x01\x02).
 */
function inspectZipEntries(bytes: Uint8Array): {
  entries: Set<string>;
  containsOdsMimetypeString: boolean;
} {
  const entries = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const len = bytes.length;

  for (let i = 0; i + 30 < len; i++) {
    // Local file header: 50 4B 03 04
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      const fnLen = bytes[i + 26] | (bytes[i + 27] << 8);
      if (fnLen > 0 && fnLen < 512 && i + 30 + fnLen <= len) {
        const name = decoder.decode(bytes.subarray(i + 30, i + 30 + fnLen)).trim();
        if (name) entries.add(name);
      }
    }
    // Central directory header: 50 4B 01 02
    if (
      i + 46 < len &&
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x01 &&
      bytes[i + 3] === 0x02
    ) {
      const fnLen = bytes[i + 28] | (bytes[i + 29] << 8);
      if (fnLen > 0 && fnLen < 512 && i + 46 + fnLen <= len) {
        const name = decoder.decode(bytes.subarray(i + 46, i + 46 + fnLen)).trim();
        if (name) entries.add(name);
      }
    }
  }

  // ODS stores uncompressed ASCII "application/vnd.oasis.opendocument.spreadsheet" right after mimetype header
  const headSlice = decoder.decode(bytes.subarray(0, Math.min(len, 4096)));
  const containsOdsMimetypeString = headSlice.includes('application/vnd.oasis.opendocument.spreadsheet');

  return { entries, containsOdsMimetypeString };
}

function isZipHeader(bytes: Uint8Array): boolean {
  return (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])
  );
}

function isOle2Header(bytes: Uint8Array): boolean {
  return startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

function inspectAndDecodeText(
  bytes: Uint8Array,
  ext: string
): { valid: true; encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252'; text: string } | { valid: false; error: string } {
  let encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' = 'utf-8';
  let payloadBytes = bytes;

  if (startsWithBytes(bytes, [0xef, 0xbb, 0xbf])) {
    encoding = 'utf-8';
    payloadBytes = bytes.subarray(3);
  } else if (startsWithBytes(bytes, [0xff, 0xfe])) {
    encoding = 'utf-16le';
    payloadBytes = bytes.subarray(2);
  } else if (startsWithBytes(bytes, [0xfe, 0xff])) {
    encoding = 'utf-16be';
    payloadBytes = bytes.subarray(2);
  }

  if (encoding === 'utf-8') {
    const sampleLen = Math.min(payloadBytes.length, 65536);
    let nonPrintableCount = 0;

    for (let i = 0; i < sampleLen; i++) {
      const b = payloadBytes[i];
      if (b === 0x00) {
        return {
          valid: false,
          error: `Unsupported file: binary null bytes detected in .${ext} file. Ensure the file is valid text, CSV, TSV, or JSON.`,
        };
      }
      if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c) {
        nonPrintableCount++;
      }
    }

    if (sampleLen > 0 && nonPrintableCount / sampleLen > 0.1) {
      return {
        valid: false,
        error: `Unsupported file: .${ext} appears to contain binary data (${Math.round(
          (nonPrintableCount / sampleLen) * 100
        )}% non-printable control bytes).`,
      };
    }
  }

  let text = '';
  try {
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(payloadBytes);
    } catch {
      text = new TextDecoder(encoding, { fatal: false }).decode(payloadBytes);
      // Excel's plain "CSV" on Windows isn't UTF-8: "José" would come out as "Jos\uFFFD". A UTF-8 file
      // with a few broken bytes stays UTF-8, or every good accent and rupee sign in it would break too.
      const broken = (text.match(/\uFFFD/g) ?? []).length;
      const good = (text.match(/[^\x00-\x7F\uFFFD]/g) ?? []).length;
      if (encoding === 'utf-8' && broken >= good) {
        encoding = 'windows-1252';
        text = new TextDecoder(encoding, { fatal: false }).decode(payloadBytes);
      }
    }
  } catch {
    return {
      valid: false,
      error: `Failed to decode .${ext} file using ${encoding.toUpperCase()} character encoding.`,
    };
  }

  if (!text.trim()) {
    return {
      valid: false,
      error: `The uploaded .${ext} file is empty and contains no lead records.`,
    };
  }

  return { valid: true, encoding, text };
}

/**
 * Validates file size, extension, raw magic-byte headers, ZIP container internals, and text sanity.
 */
export function validateSpreadsheetFile(
  rawInput: ArrayBuffer | Uint8Array,
  filename: string,
  _mimeType?: string
): FileValidationResult {
  const bytes = toUint8Array(rawInput);
  const byteLength = bytes.length;
  const ext = getExtension(filename);

  if (byteLength > MAX_IMPORT_FILE_BYTES) {
    return {
      valid: false,
      byteLength,
      error: 'File exceeds the 15 MB maximum upload size.',
    };
  }

  if (!ext || !(SUPPORTED_IMPORT_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      valid: false,
      byteLength,
      error: `Unsupported file extension "${ext ? `.${ext}` : '(none)'}". Please upload a valid CSV, TSV, TXT, XLSX, XLS, ODS, or JSON file.`,
    };
  }

  if (byteLength === 0) {
    return {
      valid: false,
      byteLength,
      error: `The uploaded .${ext} file is empty (0 bytes). Please upload a valid CSV, TSV, TXT, XLSX, XLS, ODS, or JSON file.`,
    };
  }

  const detectedFormat = ext as SupportedImportExtension;

  // 1. Magic-byte anti-spoofing check across known non-spreadsheet binaries
  const binaryMatch = detectDisguisedBinarySignature(bytes);
  if (binaryMatch) {
    return {
      valid: false,
      byteLength,
      detectedBinaryType: binaryMatch.type,
      error: `Unsupported file: this file is actually ${binaryMatch.label} (renamed to .${ext}). Please upload a valid CSV, TSV, TXT, XLSX, XLS, ODS, or JSON file.`,
    };
  }

  // 2. ZIP container verification (.xlsx, .ods, .docx, .pptx, or plain .zip)
  if (isZipHeader(bytes)) {
    const { entries, containsOdsMimetypeString } = inspectZipEntries(bytes);
    const entryArray = Array.from(entries);
    const hasWord = entryArray.some((e) => e === 'word/document.xml' || e.startsWith('word/'));
    const hasPpt = entryArray.some((e) => e === 'ppt/presentation.xml' || e.startsWith('ppt/'));
    const hasExcel =
      entryArray.includes('xl/workbook.xml') ||
      (entryArray.includes('[Content_Types].xml') && entryArray.some((e) => e.startsWith('xl/')));
    const hasOds =
      containsOdsMimetypeString ||
      (entryArray.includes('mimetype') && entryArray.includes('content.xml'));

    if (hasWord) {
      return {
        valid: false,
        byteLength,
        detectedBinaryType: 'docx',
        error: `Unsupported file: Word documents (.docx) cannot be imported directly, even when renamed to .${ext}.`,
      };
    }

    if (hasPpt) {
      return {
        valid: false,
        byteLength,
        detectedBinaryType: 'pptx',
        error: `Unsupported file: PowerPoint presentations (.pptx) cannot be imported directly, even when renamed to .${ext}.`,
      };
    }

    if (detectedFormat === 'xlsx') {
      if (!hasExcel) {
        return {
          valid: false,
          byteLength,
          detectedBinaryType: 'zip',
          error:
            'Unsupported file: ZIP archive does not contain an Excel workbook (xl/workbook.xml), even when renamed to .xlsx.',
        };
      }
      return { valid: true, detectedFormat: 'xlsx', byteLength };
    }

    if (detectedFormat === 'ods') {
      if (!hasOds) {
        return {
          valid: false,
          byteLength,
          detectedBinaryType: 'zip',
          error:
            'Unsupported file: ZIP archive is not a valid OpenDocument Spreadsheet (.ods), even when renamed to .ods.',
        };
      }
      return { valid: true, detectedFormat: 'ods', byteLength };
    }

    return {
      valid: false,
      byteLength,
      detectedBinaryType: hasExcel ? 'xlsx' : hasOds ? 'ods' : 'zip',
      error: `Unsupported file: this file is ${
        hasExcel ? 'an Excel (.xlsx) workbook' : hasOds ? 'an OpenDocument (.ods) spreadsheet' : 'a ZIP archive'
      } renamed to .${ext}. Please keep its original extension or export as CSV.`,
    };
  }

  // 3. OLE2 Compound File Binary check (allow only .xls, reject .doc/.ppt or renamed OLE2)
  if (isOle2Header(bytes)) {
    if (detectedFormat !== 'xls') {
      return {
        valid: false,
        byteLength,
        detectedBinaryType: 'ole2',
        error: `Unsupported file: legacy Microsoft Office binary cannot be imported as .${ext}. Please save as .csv or .xlsx.`,
      };
    }
    return { valid: true, detectedFormat: 'xls', byteLength };
  }

  // 4. Spreadsheet extensions expecting ZIP or OLE2 binary headers (e.g. text/garbage renamed to .xlsx / .ods / .xls)
  if (detectedFormat === 'xlsx' || detectedFormat === 'ods') {
    return {
      valid: false,
      byteLength,
      error: `Unsupported file: .${detectedFormat} file has an invalid file signature (expected Office/OpenDocument container).`,
    };
  }

  if (detectedFormat === 'xls') {
    // Allow legacy tab-delimited or XML-Spreadsheet 2003 only if clearly text/XML, otherwise pass to text sanity check
    const check = inspectAndDecodeText(bytes, ext);
    if (!check.valid) return { valid: false, byteLength, error: check.error };
    const trimmed = check.text.trimStart();
    if (!trimmed.startsWith('<?xml') && !trimmed.includes('\t') && !trimmed.includes(',')) {
      return {
        valid: false,
        byteLength,
        error: 'Unsupported file: .xls file does not have a valid Excel binary header or tabular content.',
      };
    }
    return { valid: true, detectedFormat: 'xls', encoding: check.encoding, decodedText: check.text, byteLength };
  }

  // 5. Text formats: csv, tsv, txt, json
  const decoded = inspectAndDecodeText(bytes, ext);
  if (!decoded.valid) {
    return {
      valid: false,
      byteLength,
      error: decoded.error,
    };
  }

  return {
    valid: true,
    detectedFormat,
    encoding: decoded.encoding,
    decodedText: decoded.text,
    byteLength,
  };
}
