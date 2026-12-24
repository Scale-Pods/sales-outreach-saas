import {
  SupportedImportExtension,
  validateSpreadsheetFile,
} from './file-validator';

export const MAX_CUSTOM_VARIABLES = 10;

export const STANDARD_LEAD_FIELDS = [
  'email',
  'first_name',
  'last_name',
  'company',
  'job_title',
  'phone',
  'website',
  'country',
  'state',
  'city',
  'timezone',
] as const;

/** Lead fields that describe where the lead is (used for their timezone). */
export const LOCATION_LEAD_FIELDS = ['country', 'state', 'city', 'timezone'] as const;

export type StandardLeadField = (typeof STANDARD_LEAD_FIELDS)[number];
export type ImportTargetField = StandardLeadField | 'custom' | 'skip';

export interface ParsedTabularData {
  headers: string[];
  rows: string[][];
}

export interface ParsedLeadImportResult extends ParsedTabularData {
  detectedFormat: SupportedImportExtension;
  fileSizeBytes: number;
  rowCount: number;
  delimiter?: string;
}

/**
 * RFC 4180-compatible single CSV/delimited line parser handling quoted values and escaped quotes.
 */
export function parseCsvLine(line: string, delimiter = ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Auto-detects comma, tab, semicolon, or pipe delimiters from sample lines outside quoted fields.
 */
export function detectTextDelimiter(text: string, preferred?: string): ',' | '\t' | ';' | '|' {
  if (preferred === '\t') return '\t';
  const sampleLines = (text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);

  if (sampleLines.length === 0) return ',';

  const candidates: Array<',' | '\t' | ';' | '|'> = [',', '\t', ';', '|'];
  let bestDelim: ',' | '\t' | ';' | '|' = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delim && !inQuotes) {
          count++;
        }
      }
      return count;
    });

    const first = counts[0] || 0;
    if (first === 0) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = first * 10 + consistent * 50;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

/**
 * Full RFC 4180 multi-line state-machine parser supporting `,`, `\t`, `;`, `|` and quoted embedded newlines.
 */
export function parseDelimitedTextToTable(
  rawText: string,
  preferredDelimiter?: ',' | '\t' | ';' | '|'
): ParsedTabularData & { delimiter: string } {
  const cleaned = (rawText || '').replace(/^\uFEFF/, '');
  if (!cleaned.trim()) return { headers: [], rows: [], delimiter: ',' };

  const delimiter = preferredDelimiter || detectTextDelimiter(cleaned);
  const records: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '"') {
      if (inQuotes && cleaned[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(current.trim());
      current = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i++;
      }
      row.push(current.trim());
      if (row.some((cell) => cell !== '')) {
        records.push(row);
      }
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }

  row.push(current.trim());
  if (row.some((cell) => cell !== '')) {
    records.push(row);
  }

  if (records.length === 0) return { headers: [], rows: [], delimiter };

  const headers = records[0].map((h, idx) => h || `Column_${idx + 1}`);
  const rows = records.slice(1).map((r) => headers.map((_, idx) => (r[idx] ?? '').trim()));

  return { headers, rows, delimiter };
}

/**
 * Parses CSV/TSV/delimited text into clean headers + data rows.
 */
export function parseCsvTextToTable(csvText: string): ParsedTabularData {
  const { headers, rows } = parseDelimitedTextToTable(csvText);
  return { headers, rows };
}

/**
 * Parses .xlsx / .xls / .ods ArrayBuffer or Uint8Array via on-demand SheetJS import.
 */
export async function parseExcelBufferToTable(buffer: ArrayBuffer | Uint8Array): Promise<ParsedTabularData> {
  const XLSX = await import('xlsx');
  let workbook: any;
  try {
    workbook = XLSX.read(buffer, { type: 'array' });
  } catch (err: any) {
    throw new Error(
      `Unsupported or corrupted spreadsheet file: ${err?.message || 'unable to read workbook'}.`
    );
  }
  const firstSheetName = workbook?.SheetNames?.[0];
  if (!firstSheetName) {
    throw new Error('Spreadsheet contains no worksheets.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
  const nonEmpty = rawMatrix.filter(
    (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
  );
  if (nonEmpty.length === 0) return { headers: [], rows: [] };

  const headers = nonEmpty[0].map((h, idx) => String(h ?? '').trim() || `Column_${idx + 1}`);
  const rows = nonEmpty.slice(1).map((row) =>
    headers.map((_, idx) => String(row[idx] ?? '').trim())
  );

  return { headers, rows };
}

/**
 * Parses JSON lead arrays (`[...]` or `{ leads: [...] }`) into headers + data rows.
 */
export function parseJsonTextToTable(jsonText: string): ParsedTabularData {
  let parsed: any;
  try {
    parsed = JSON.parse((jsonText || '').replace(/^\uFEFF/, '').trim());
  } catch {
    throw new Error('Invalid JSON file: syntax error while parsing JSON.');
  }

  let items: any[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    for (const key of ['leads', 'data', 'rows', 'items', 'records']) {
      if (Array.isArray(parsed[key])) {
        items = parsed[key];
        break;
      }
    }
  }

  if (!items || !Array.isArray(items) || items.length === 0) {
    throw new Error('JSON file must be a non-empty array of lead objects or `{ "leads": [...] }`.');
  }

  const objectItems = items.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
  if (objectItems.length === 0) {
    throw new Error('JSON file does not contain valid lead objects.');
  }

  const headerSet = new Set<string>();
  for (const obj of objectItems) {
    for (const k of Object.keys(obj)) {
      if (k && String(k).trim()) {
        headerSet.add(String(k).trim());
      }
    }
  }

  const headers = Array.from(headerSet);
  if (headers.length === 0) {
    throw new Error('JSON lead objects contain no readable fields.');
  }

  const rows = objectItems
    .map((obj) =>
      headers.map((h) => {
        const val = obj[h];
        if (val === null || val === undefined) return '';
        if (typeof val === 'object') return JSON.stringify(val);
        return String(val).trim();
      })
    )
    .filter((r) => r.some((cell) => cell !== ''));

  return { headers, rows };
}

/**
 * Unified validated multi-format lead file parser (magic-byte check + parsing + empty-row guard).
 */
export async function parseLeadImportFile(input: {
  buffer: ArrayBuffer | Uint8Array;
  filename: string;
  mimeType?: string;
}): Promise<ParsedLeadImportResult> {
  const bytes = input.buffer instanceof Uint8Array ? input.buffer : new Uint8Array(input.buffer);
  const validation = validateSpreadsheetFile(bytes, input.filename, input.mimeType);

  if (!validation.valid || !validation.detectedFormat) {
    throw new Error(validation.error || 'Unsupported file format.');
  }

  const format = validation.detectedFormat;
  let table: ParsedTabularData = { headers: [], rows: [] };
  let delimiter: string | undefined;

  if (format === 'xlsx' || format === 'ods') {
    table = await parseExcelBufferToTable(bytes);
  } else if (format === 'xls') {
    if (validation.decodedText) {
      const parsed = parseDelimitedTextToTable(validation.decodedText, '\t');
      table = { headers: parsed.headers, rows: parsed.rows };
      delimiter = parsed.delimiter;
    } else {
      table = await parseExcelBufferToTable(bytes);
    }
  } else if (format === 'json') {
    table = parseJsonTextToTable(validation.decodedText || '');
  } else if (format === 'tsv') {
    const parsed = parseDelimitedTextToTable(validation.decodedText || '', '\t');
    table = { headers: parsed.headers, rows: parsed.rows };
    delimiter = parsed.delimiter;
  } else {
    const parsed = parseDelimitedTextToTable(validation.decodedText || '');
    table = { headers: parsed.headers, rows: parsed.rows };
    delimiter = parsed.delimiter;
  }

  if (table.headers.length === 0 || table.rows.length === 0) {
    throw new Error(
      `The uploaded .${format} file contains ${
        table.headers.length > 0 ? 'headers only (0 data rows)' : 'no data rows'
      }. Add at least one lead row and try again.`
    );
  }

  return {
    headers: table.headers,
    rows: table.rows,
    detectedFormat: format,
    fileSizeBytes: bytes.byteLength,
    rowCount: table.rows.length,
    delimiter,
  };
}

const EXCLUSION_KEYWORDS = [
  'status',
  'verified',
  'valid',
  'score',
  'date',
  'replied',
  'other',
  'bounce',
  'unsub',
  'note',
  'history',
  'count',
  'state',
];

function isExcludedHeader(slug: string): boolean {
  const parts = slug.split('_').filter(Boolean);
  return parts.some((p) => EXCLUSION_KEYWORDS.includes(p)) || /user_replied/i.test(slug);
}

function scoreHeaderForField(header: string, field: StandardLeadField): number {
  const slug = header
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!slug) return 0;

  // Location fields are matched before the exclusion list (which contains "state").
  if (field === 'country') {
    if (slug === 'country' || slug === 'country_name' || slug === 'country_code') return 100;
    if (slug === 'person_country' || slug === 'lead_country' || slug === 'contact_country') return 95;
    if (slug === 'company_country' || slug === 'hq_country') return 70;
    return 0;
  }
  if (field === 'state') {
    if (slug === 'state' || slug === 'province' || slug === 'state_province' || slug === 'state_or_province') return 100;
    if (slug === 'region' || slug === 'person_state' || slug === 'lead_state' || slug === 'contact_state') return 90;
    if (slug === 'company_state' || slug === 'hq_state') return 65;
    return 0;
  }
  if (field === 'city') {
    if (slug === 'city' || slug === 'town') return 100;
    if (slug === 'person_city' || slug === 'lead_city' || slug === 'contact_city') return 95;
    if (slug === 'company_city' || slug === 'hq_city') return 65;
    return 0;
  }
  if (field === 'timezone') {
    if (slug === 'timezone' || slug === 'time_zone' || slug === 'tz') return 100;
    if (slug === 'lead_timezone' || slug === 'local_timezone' || slug === 'contact_timezone') return 95;
    return 0;
  }

  if (isExcludedHeader(slug)) return 0;

  // Phone must win over Company for `company_phone_number`
  const looksLikePhone =
    /(?:^|_)(phone|phone_number|mobile|tel|telephone|cell|whatsapp)(?:_|$)/.test(slug);

  if (field === 'phone') {
    if (slug === 'phone' || slug === 'phone_number') return 100;
    if (slug === 'work_phone' || slug === 'company_phone_number' || slug === 'company_phone') return 92;
    if (looksLikePhone) return 85;
    return 0;
  }

  if (looksLikePhone) return 0;

  if (field === 'email') {
    if (slug === 'email' || slug === 'email_address') return 100;
    if (slug === 'work_email' || slug === 'business_email' || slug === 'corporate_email') return 95;
    if (slug === 'primary_email' || slug === 'lead_email') return 90;
    if (slug === 'personal_email') return 60;
    if (slug.endsWith('_email') || slug.includes('email')) return 45;
    return 0;
  }

  if (field === 'first_name') {
    if (slug === 'first_name' || slug === 'firstname') return 100;
    if (slug === 'fname' || slug === 'given_name') return 90;
    if (slug === 'name' || slug === 'contact_name' || slug === 'full_name') return 55;
    return 0;
  }

  if (field === 'last_name') {
    if (slug === 'last_name' || slug === 'lastname') return 100;
    if (slug === 'lname' || slug === 'surname' || slug === 'family_name') return 90;
    return 0;
  }

  if (field === 'company') {
    if (slug === 'company' || slug === 'company_name' || slug === 'companyname') return 100;
    if (slug === 'organization' || slug === 'organisation' || slug === 'org') return 85;
    if (slug === 'account_name' || slug === 'business_name') return 75;
    return 0;
  }

  if (field === 'job_title') {
    if (slug === 'job_title' || slug === 'jobtitle') return 100;
    if (slug === 'title' || slug === 'role' || slug === 'position' || slug === 'designation') return 85;
    return 0;
  }

  if (field === 'website') {
    if (slug === 'website' || slug === 'company_website' || slug === 'website_url') return 100;
    if (slug === 'domain' || slug === 'company_domain') return 90;
    if (slug === 'url' || slug === 'site') return 75;
    return 0;
  }

  return 0;
}

/**
 * Intelligent 1-to-1 column auto-mapper.
 * - Excludes status/verified/other/replied columns from standard fields
 * - Prioritizes phone before company (so company_phone_number -> phone)
 * - Assigns each standard field to at most ONE highest-scoring column
 * - Defaults all unmapped columns to 'skip' (0 custom variables auto-selected)
 */
export function autoMapImportHeaders(headers: string[]): Record<string, ImportTargetField> {
  const result: Record<string, ImportTargetField> = {};
  for (const h of headers) {
    result[h] = 'skip';
  }

  const assignedHeaders = new Set<string>();
  // Priority order: phone before company, email first
  const priorityOrder: StandardLeadField[] = [
    'email',
    'phone',
    'first_name',
    'last_name',
    'company',
    'job_title',
    'website',
    'timezone',
    'country',
    'city',
    'state',
  ];

  for (const field of priorityOrder) {
    let bestHeader: string | null = null;
    let bestScore = 0;

    for (const h of headers) {
      if (assignedHeaders.has(h)) continue;
      const sc = scoreHeaderForField(h, field);
      if (sc > bestScore) {
        bestScore = sc;
        bestHeader = h;
      }
    }

    if (bestHeader && bestScore > 0) {
      result[bestHeader] = field;
      assignedHeaders.add(bestHeader);
    }
  }

  // "Phone 2", "Alt mobile", "WhatsApp 3": keep them as custom columns, so WhatsApp can try them in order
  let custom = 0;
  for (const h of headers) {
    if (assignedHeaders.has(h) || custom >= MAX_CUSTOM_VARIABLES) continue;
    const slot = detectPhoneSlot(h);
    if (slot && slot > 1) {
      result[h] = 'custom';
      custom++;
    }
  }

  return result;
}

/**
 * Validates and builds Google Sheets CSV export URL from a user-supplied Google Sheets URL.
 */
export function isAllowedGoogleSheetHost(hostname: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  return (
    host === 'docs.google.com' ||
    host === 'drive.google.com' ||
    host.endsWith('.googleusercontent.com')
  );
}

export function isGoogleHtmlSignInResponse(text: string): boolean {
  const sample = (text || '').trim().slice(0, 2000).toLowerCase();
  if (!sample) return true;
  if (sample.startsWith('<!doctype') || sample.startsWith('<html')) return true;
  if (sample.includes('accounts.google.com/servicelogin') || sample.includes('<title>google sheets')) {
    return true;
  }
  return false;
}

/**
 * Safely parses a Google Sheets URL into its CSV export URL.
 * Blocks all non-Google / SSRF hostnames.
 */
export function parseGoogleSheetsExportUrl(rawUrl: string): {
  valid: boolean;
  exportUrl?: string;
  sheetId?: string;
  gid?: string;
  error?: string;
} {
  try {
    const parsed = new URL((rawUrl || '').trim());
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTPS Google Sheets URLs are supported.' };
    }
    if (parsed.hostname.toLowerCase() !== 'docs.google.com') {
      return { valid: false, error: 'URL must be a valid docs.google.com/spreadsheets link.' };
    }
    const match = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (!match) {
      return { valid: false, error: 'Could not extract Google Sheet ID from URL.' };
    }
    const sheetId = match[1];
    let gid = parsed.searchParams.get('gid') || '';
    if (!gid && parsed.hash) {
      const hashMatch = parsed.hash.match(/gid=(\d+)/);
      if (hashMatch) gid = hashMatch[1];
    }
    if (!gid) {
      gid = '0';
    }
    const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${encodeURIComponent(
      gid
    )}`;
    return { valid: true, exportUrl, sheetId, gid };
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }
}

/** Splits a full name into first name (first word) and last name (remaining words). */
export function splitFullName(fullName: string | null | undefined): { first_name: string; last_name: string } {
  const cleaned = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return { first_name: '', last_name: '' };
  const parts = cleaned.split(' ');
  return {
    first_name: parts[0] || '',
    last_name: parts.slice(1).join(' '),
  };
}

/** Recognizes secondary/tertiary phone column headers for multi-phone imports (Item 10). */
export function detectPhoneSlot(header: string): 1 | 2 | 3 | 4 | 5 | null {
  const h = String(header || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (/^(?:phone|mobile|whatsapp|tel|contact)(?:_?(?:1|primary|number))?$/.test(h) || /^primary_(?:phone|mobile|whatsapp|tel|contact)$/.test(h)) return 1;
  if (/^(?:phone|mobile|whatsapp|tel|contact)_?(?:2|alt|secondary|backup)$/.test(h) || /^(?:alt|alternate|secondary|backup)_(?:phone|mobile|whatsapp|tel|contact)$/.test(h)) return 2;
  if (/^(?:phone|mobile|whatsapp|tel|contact)_?3$/.test(h)) return 3;
  if (/^(?:phone|mobile|whatsapp|tel|contact)_?4$/.test(h)) return 4;
  if (/^(?:phone|mobile|whatsapp|tel|contact)_?5$/.test(h)) return 5;
  return null;
}

/**
 * Normalizes messy phone strings (spaces, dashes, brackets, dots, 00 prefix, trunk 0, extensions)
 * into E.164 using `defaultCountryCode` when the country code is omitted.
 */
export function normalizeMessyPhone(
  raw: string | null | undefined,
  defaultCountryCode = '+91'
): { ok: true; e164: string; assumedCountry: boolean } | { ok: false; reason: string } {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\b(?:ext|extension|x)\.?\s*\d+$/i, '')
    .replace(/^whatsapp:\s*/i, '')
    .replace(/^tel:\s*/i, '')
    .replace(/^00/, '+')
    .replace(/[\s\-().\u00A0/]+/g, '')
    .trim();

  if (!cleaned) return { ok: false, reason: 'Empty phone number' };
  if (/[^0-9+]/.test(cleaned)) return { ok: false, reason: 'Contains letters or unsupported symbols' };
  if (cleaned.lastIndexOf('+') > 0) return { ok: false, reason: "Invalid '+' position" };

  const ccDigits = String(defaultCountryCode || '').replace(/\D/g, '');
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1);
    if (digits.length < 8) return { ok: false, reason: 'Too short (min 8 digits)' };
    if (digits.length > 15) return { ok: false, reason: 'Too long (max 15 digits)' };
    return { ok: true, e164: `+${digits}`, assumedCountry: false };
  }

  if (cleaned.length < 7) return { ok: false, reason: 'Too short' };
  if (cleaned.length > 15) return { ok: false, reason: 'Too long (max 15 digits)' };

  if (ccDigits && (cleaned.length === 10 || (cleaned.length === 11 && cleaned.startsWith('0')))) {
    const full = `${ccDigits}${cleaned.replace(/^0+/, '')}`;
    if (full.length >= 8 && full.length <= 15) {
      return { ok: true, e164: `+${full}`, assumedCountry: true };
    }
  }
  if (cleaned.length >= 11 && cleaned.length <= 15) {
    return { ok: true, e164: `+${cleaned}`, assumedCountry: false };
  }
  if (ccDigits) {
    const full = `${ccDigits}${cleaned.replace(/^0+/, '')}`;
    if (full.length >= 8 && full.length <= 15) {
      return { ok: true, e164: `+${full}`, assumedCountry: true };
    }
  }
  return { ok: false, reason: 'Missing country code (e.g. +91 or +1)' };
}

/** Detects whether pasted lines start with a phone number or an email address. */
export function detectPasteFirstColumn(text: string): 'phone' | 'email' | 'unknown' {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);
  let phoneHits = 0;
  let emailHits = 0;
  for (const line of lines) {
    const first = (line.split(/[,\t;|]+/)[0] || '').trim();
    if (!first) continue;
    if (first.includes('@')) emailHits++;
    else if (normalizeMessyPhone(first, '+91').ok) phoneHits++;
  }
  if (phoneHits > emailHits) return 'phone';
  if (emailHits > phoneHits) return 'email';
  return 'unknown';
}
