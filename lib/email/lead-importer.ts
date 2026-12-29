import {
  SupportedImportExtension,
  validateSpreadsheetFile,
} from './file-validator';
import { readPhone } from '@/lib/leads/phone';
import { visibleText } from '@/lib/leads/text';
import { OTHER_PERSON, headerSlug, isFullNameHeader, isPlainNameHeader } from '@/lib/leads/headers';
import { IMPORT_LIMITS, cutCell, tooManyColumns, tooManyRows, type TableLimits } from '@/lib/leads/limits';
import { zipProblem } from '@/lib/leads/zip-guard';
import { splitName } from '@/lib/leads/names';

export { headerSlug, isFullNameHeader };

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
  /** The worksheet it came from, when the file has more than one. */
  sheet?: string;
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
      } else if (inQuotes || current.trim() === '') {
        inQuotes = !inQuotes;
      } else {
        current += ch; // a quote inside an unquoted cell is just text: 5" pipe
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

    // the count most lines share: a title line above the header has no separator at all
    const tally = new Map<number, number>();
    for (const c of counts) if (c > 0) tally.set(c, (tally.get(c) ?? 0) + 1);
    const first = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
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
 * Returns every row as it stands, the header row included.
 */
export function parseDelimitedTextToMatrix(
  rawText: string,
  preferredDelimiter?: ',' | '\t' | ';' | '|',
  limits: TableLimits = IMPORT_LIMITS
): { matrix: string[][]; delimiter: string } {
  let cleaned = (rawText || '').replace(/^\uFEFF/, '');
  if (!cleaned.trim()) return { matrix: [], delimiter: ',' };

  // Excel's own first line naming the separator: "sep=;"
  const sep = /^\s*"?sep=([,;|\t])"?[ \t]*(?:\r?\n|$)/i.exec(cleaned);
  if (sep) cleaned = cleaned.slice(sep[0].length);
  const delimiter = preferredDelimiter || (sep?.[1] as ',' | '\t' | ';' | '|') || detectTextDelimiter(cleaned);
  const records: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;
  // Ten lines above the limit leave room for a title and the header; the exact check comes later.
  const take = (cell: string) => {
    row.push(cutCell(cell.trim()));
    // empty columns at the end of a line are only the sheet's margin
    if (row.length > limits.columns && row[row.length - 1] !== '') throw new Error(tooManyColumns(limits.columns));
    if (row.length > 5_000) throw new Error(tooManyColumns(limits.columns));
  };
  const keep = () => {
    if (row.some((cell) => cell !== '')) records.push(row);
    if (records.length > limits.rows + 10) throw new Error(tooManyRows(limits.rows));
  };

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '"') {
      if (inQuotes && cleaned[i + 1] === '"') {
        current += '"';
        i++;
      } else if (inQuotes || current.trim() === '') {
        inQuotes = !inQuotes;
      } else {
        current += ch; // a quote inside an unquoted cell is just text: 5" pipe
      }
    } else if (ch === delimiter && !inQuotes) {
      take(current);
      current = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i++;
      }
      take(current);
      keep();
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }

  take(current);
  keep();

  return { matrix: records, delimiter };
}

/** The same, with the first row taken as the header. */
export function parseDelimitedTextToTable(
  rawText: string,
  preferredDelimiter?: ',' | '\t' | ';' | '|'
): ParsedTabularData & { delimiter: string } {
  const { matrix: records, delimiter } = parseDelimitedTextToMatrix(rawText, preferredDelimiter);
  if (records.length === 0) return { headers: [], rows: [], delimiter };

  const headers = records[0].map((h, idx) => h || `Column_${idx + 1}`);
  const rows = records.slice(1).map((r) => headers.map((_, idx) => (r[idx] ?? '').trim()));

  return { headers, rows, delimiter };
}

/** An email address or a phone number, going by the value alone. */
function isContactValue(c: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) || (c.replace(/\D/g, '').length >= 8 && readPhone(c, 'IN').ok);
}

/** Rows we can write to: a column named phone or email, or one whose values are. */
function hasContacts(t: ParsedTabularData): boolean {
  if (t.headers.some((h) => scoreHeaderForField(h, 'email') > 0 || scoreHeaderForField(h, 'phone') > 0)) return true;
  const some = t.rows.slice(0, 50);
  return t.headers.some((_, i) => {
    const values = some.map((r) => r[i]).filter(Boolean);
    return values.length > 0 && values.filter(isContactValue).length / values.length > 0.6;
  });
}

/**
 * Turns raw rows into a header and data rows, the way people really lay sheets out: title lines above
 * the header are left out, a list with no header row gets "Column 1", "Column 2"… and keeps its first
 * row, and two columns with the same name stay apart ("Phone", "Phone 2").
 */
export function tableFromMatrix(matrix: string[][]): ParsedTabularData {
  const filled = matrix.filter((r) => r.some((c) => visibleText(c) !== ''));
  if (filled.length === 0) return { headers: [], rows: [] };
  const width = Math.max(...filled.map((r) => r.length));
  const cells = (r: string[]) => r.map((c) => visibleText(c)).filter(Boolean);
  const isData = (r: string[]) => cells(r).some(isContactValue);
  const known = (r: string[]) => cells(r).filter((c) => c.length <= 60 && ALL_FIELDS.some((f) => scoreHeaderForField(c, f) > 0)).length;

  // A row naming two columns we know is the header, even under a title like "Call list, 98765 43210".
  const top = filled.slice(0, 10);
  let headerAt = top.findIndex((r) => !isData(r) && known(r) >= Math.min(2, width));
  if (headerAt < 0) {
    headerAt = 0;
    for (let i = 0; i < top.length; i++) {
      const row = top[i];
      if (isData(row)) {
        // The row just above the first lead is the header only when it names that lead's phone or email
        // column. Otherwise every row stays: a lead we can't read must not turn into the column names.
        const at = row.findIndex((c) => isContactValue(visibleText(c)));
        const named = i > 0 ? visibleText(top[i - 1][at]) : '';
        headerAt = named && !named.includes('@') && !/\d{4}/.test(named.replace(/[\s().-]/g, '')) ? i - 1 : -1;
        break;
      }
      if (known(row) > 0 && (cells(row).length > 1 || width === 1)) {
        headerAt = i;
        break;
      }
    }
  }

  const seen = new Map<string, number>();
  const name = (raw: string, idx: number): string => {
    const base = visibleText(raw).replace(/\s+/g, ' ') || `Column ${idx + 1}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n === 1 ? base : name(`${base} ${n}`, idx);
  };
  const headers: string[] = [];
  for (let i = 0; i < width; i++) headers.push(name(headerAt >= 0 ? (filled[headerAt][i] ?? '') : '', i));
  const rows = (headerAt >= 0 ? filled.slice(headerAt + 1) : filled.slice()).map((r) => headers.map((_, i) => visibleText(r[i])));
  // a column with no name and nothing in it is only the sheet's margin
  const keep = headers.map((_, i) => rows.some((r) => r[i] !== '') || (headerAt >= 0 && visibleText(filled[headerAt][i]) !== ''));
  return { headers: headers.filter((_, i) => keep[i]), rows: rows.map((r) => r.filter((_, i) => keep[i])) };
}

/**
 * Parses CSV/TSV/delimited text into clean headers + data rows.
 */
export function parseCsvTextToTable(csvText: string, limits: TableLimits = IMPORT_LIMITS): ParsedTabularData {
  return withinLimits(tableFromMatrix(parseDelimitedTextToMatrix(csvText, undefined, limits).matrix), limits);
}

/** The table as it is, or an error saying what is too much. */
function withinLimits(table: ParsedTabularData, limits: TableLimits): ParsedTabularData {
  if (table.headers.length > limits.columns) throw new Error(tooManyColumns(limits.columns));
  if (table.rows.length > limits.rows) throw new Error(tooManyRows(limits.rows));
  return table;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One spreadsheet cell as the person sees it: 15% and not 0.15, "31 Dec 2026" and not 46387, and a
 * phone number with every digit, even where Excel shows 9.19877E+11.
 */
function sheetCellText(XLSX: any, cell: any, date1904 = false): string {
  if (!cell || cell.v === undefined || cell.v === null || cell.t === 'e' || cell.t === 'z') return '';
  if (cell.t !== 'n') return String(cell.t === 'b' ? (cell.v ? 'Yes' : 'No') : cell.v).trim();
  const format = String(cell.z ?? 'General');
  const dates = XLSX.SSF ?? XLSX.default?.SSF;
  if (dates?.is_date(format)) {
    const d = dates.parse_date_code(cell.v, { date1904 }); // older Mac files count days from 1904
    if (d) {
      const time = d.H || d.M ? `${String(d.H).padStart(2, '0')}:${String(d.M).padStart(2, '0')}` : '';
      const day = d.y > 1900 ? `${d.d} ${MONTHS[d.m - 1]} ${d.y}` : '';
      return [day, time].filter(Boolean).join(' ');
    }
  }
  const shown = String(cell.w ?? '').trim();
  const plain = Number.isInteger(cell.v) && Math.abs(cell.v) < 1e21 ? BigInt(cell.v).toString() : shown || String(cell.v);
  if (/^general$/i.test(format) || /E\+?\d/i.test(shown) || /^#+$/.test(shown) || !shown) return plain;
  return shown;
}

/**
 * Parses .xlsx / .xls / .ods ArrayBuffer or Uint8Array via on-demand SheetJS import.
 */
export async function parseExcelBufferToTable(buffer: ArrayBuffer | Uint8Array, limits: TableLimits = IMPORT_LIMITS): Promise<ParsedTabularData> {
  const XLSX = await import('xlsx');
  let workbook: any;
  try {
    // Only the values are read, and only as many rows as may be used (plus a title and a few blank lines).
    workbook = XLSX.read(buffer, { type: 'array', cellNF: true, sheetRows: limits.rows + 100, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false });
  } catch (err: any) {
    throw new Error(
      `Unsupported or corrupted spreadsheet file: ${err?.message || 'unable to read workbook'}.`
    );
  }
  const names: string[] = workbook?.SheetNames ?? [];
  if (names.length === 0) {
    throw new Error('Spreadsheet contains no worksheets.');
  }

  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const read = (sheetName: string): ParsedTabularData => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet?.['!ref']) return { headers: [], rows: [] };
    // Going by the cells that exist, never by the size the sheet claims: one stray cell in the last
    // corner (or a crafted size) would otherwise mean walking 17 billion empty cells.
    const byRow = new Map<number, [number, string][]>();
    let right = -1;
    let left = Infinity;
    for (const address of Object.keys(sheet)) {
      if (address[0] === '!') continue;
      const text = cutCell(sheetCellText(XLSX, sheet[address], date1904));
      if (text === '') continue;
      const { r, c } = XLSX.utils.decode_cell(address);
      const row = byRow.get(r);
      if (row) row.push([c, text]);
      else byRow.set(r, [[c, text]]);
      if (c > right) right = c;
      if (c < left) left = c;
    }
    if (byRow.size > limits.rows + 10) throw new Error(tooManyRows(limits.rows));
    const used = new Set<number>();
    for (const row of byRow.values()) for (const [c] of row) used.add(c);
    if (used.size > limits.columns) throw new Error(tooManyColumns(limits.columns));
    // columns far apart are brought together, so a wide empty gap costs nothing
    const columns = right - left < 1_000 ? Array.from({ length: right - left + 1 }, (_, k) => left + k) : [...used].sort((a, b) => a - b);
    const place = new Map(columns.map((c, k) => [c, k]));
    const matrix = [...byRow.keys()]
      .sort((a, b) => a - b)
      .map((r) => {
        const out: string[] = Array.from({ length: columns.length }, () => '');
        for (const [c, text] of byRow.get(r)!) out[place.get(c)!] = text;
        return out;
      });
    return { ...withinLimits(tableFromMatrix(matrix), limits), ...(names.length > 1 ? { sheet: sheetName } : {}) };
  };
  // The first sheet with leads in it: people often keep a cover or notes sheet in front.
  let first: ParsedTabularData | null = null;
  for (const sheetName of names.slice(0, 20)) {
    const table = read(sheetName);
    if (table.rows.length === 0) {
      if (!first && table.headers.length > 0) first = table;
      continue;
    }
    if (hasContacts(table)) return table;
    if (!first || first.rows.length === 0) first = table;
  }
  return first ?? { headers: [], rows: [] };
}

/**
 * Parses JSON lead arrays (`[...]` or `{ leads: [...] }`) into headers + data rows.
 */
export function parseJsonTextToTable(jsonText: string, limits: TableLimits = IMPORT_LIMITS): ParsedTabularData {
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

  if (objectItems.length > limits.rows) throw new Error(tooManyRows(limits.rows));
  const headerSet = new Set<string>();
  for (const obj of objectItems) {
    for (const k of Object.keys(obj)) {
      if (k && String(k).trim()) {
        headerSet.add(String(k).trim());
      }
    }
    if (headerSet.size > limits.columns) throw new Error(tooManyColumns(limits.columns));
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
        if (typeof val === 'object') return cutCell(JSON.stringify(val));
        return cutCell(String(val).trim());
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
  limits?: TableLimits;
}): Promise<ParsedLeadImportResult> {
  const limits = input.limits ?? IMPORT_LIMITS;
  const bytes = input.buffer instanceof Uint8Array ? input.buffer : new Uint8Array(input.buffer);
  const validation = validateSpreadsheetFile(bytes, input.filename, input.mimeType);

  if (!validation.valid || !validation.detectedFormat) {
    throw new Error(validation.error || 'Unsupported file format.');
  }

  const format = validation.detectedFormat;
  let table: ParsedTabularData = { headers: [], rows: [] };
  let delimiter: string | undefined;

  if (format === 'xlsx' || format === 'ods') {
    const problem = await zipProblem(bytes);
    if (problem) throw new Error(problem);
    table = await parseExcelBufferToTable(bytes, limits);
  } else if (format === 'xls') {
    if (validation.decodedText) {
      const parsed = parseDelimitedTextToMatrix(validation.decodedText, '\t', limits);
      table = tableFromMatrix(parsed.matrix);
      delimiter = parsed.delimiter;
    } else {
      table = await parseExcelBufferToTable(bytes, limits);
    }
  } else if (format === 'json') {
    table = parseJsonTextToTable(validation.decodedText || '', limits);
  } else if (format === 'tsv') {
    const parsed = parseDelimitedTextToMatrix(validation.decodedText || '', '\t', limits);
    table = tableFromMatrix(parsed.matrix);
    delimiter = parsed.delimiter;
  } else {
    const parsed = parseDelimitedTextToMatrix(validation.decodedText || '', undefined, limits);
    table = tableFromMatrix(parsed.matrix);
    delimiter = parsed.delimiter;
  }

  withinLimits(table, limits);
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
    sheet: table.sheet,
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

/** Every field a header can be matched to. */
const ALL_FIELDS: readonly StandardLeadField[] = STANDARD_LEAD_FIELDS;

const PHONE_WORD = /(?:^|_)(phone|mobile|mob|tel|telephone|cell|cellphone|whatsapp|msisdn|ph|wa_number|wa_no)(?=_|\d|$)/;
/** Columns about a phone number that aren't the number: "phone type", "whatsapp opt in", "phone country code". */
const ABOUT_PHONE = /(?:^|_)(type|carrier|opt|optin|consent|country|code|isd|std|ext|extension|time|link|url|group|status|verified|valid|name|message|template)(?=_|$)/;

/** A column with the lead's phone number, going by its header. */
export function isPhoneHeader(header: string): boolean {
  const slug = headerSlug(header);
  if (OTHER_PERSON.test(slug)) return false;
  if (/^(?:contact|calling|alternate|alternative|other|secondary)_(?:number|no|num)(?:_\d)?$/.test(slug)) return true;
  return PHONE_WORD.test(slug) && !ABOUT_PHONE.test(slug);
}

/** A column with only the country code of the number next to it: "Country Code", "ISD code", "+91". */
export function isDialCodeHeader(header: string): boolean {
  return /^(?:(?:phone|mobile|tel|whatsapp|contact)_)?(?:country_code|countrycode|isd|isd_code|dial_code|dialing_code|dialling_code|calling_code|cc)$/.test(headerSlug(header));
}

function scoreHeaderForField(header: string, field: StandardLeadField): number {
  const slug = headerSlug(header);

  if (!slug) return 0;

  // Location fields are matched before the exclusion list (which contains "state").
  if (field === 'country') {
    if (slug === 'country' || slug === 'country_name' || slug === 'nation' || slug === 'country_code') return 100;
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
  const looksLikePhone = isPhoneHeader(header);

  if (field === 'phone') {
    if (!looksLikePhone) return 0;
    // "Phone 2" and "Alternate mobile" are second choices, whatever else the file has
    if ((detectPhoneSlot(header) ?? 1) > 1) return 40;
    if (slug === 'phone' || slug === 'phone_number') return 100;
    if (/^(?:whatsapp|mobile|cell)(?:_(?:phone|number|no|num))*$/.test(slug)) return 96;
    if (slug === 'work_phone' || slug === 'company_phone_number' || slug === 'company_phone') return 92;
    return 94;
  }

  if (looksLikePhone || isDialCodeHeader(header)) return 0;

  if (field === 'email') {
    if (slug === 'email' || slug === 'email_address') return 100;
    if (slug === 'work_email' || slug === 'business_email' || slug === 'corporate_email') return 95;
    if (slug === 'primary_email' || slug === 'lead_email') return 90;
    if (slug === 'personal_email') return 60;
    if (slug === 'email_id' || slug === 'mail' || slug === 'mail_id' || slug === 'email_1') return 90;
    if (slug.endsWith('_email') || slug.includes('email')) return 45;
    return 0;
  }

  if (field === 'first_name') {
    if (slug === 'first_name' || slug === 'firstname') return 100;
    if (slug === 'fname' || slug === 'given_name') return 90;
    if (isFullNameHeader(header)) return slug === 'name' || slug === 'full_name' ? 60 : isPlainNameHeader(header) ? 55 : 45;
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
    if (/^(?:firm|firm_name|business|brand|brand_name|shop_name|store_name|employer|current_company|organi[sz]ation_name|name_of_(?:the_)?(?:company|business|firm))$/.test(slug)) return 70;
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

/** Splits a full name into the name to greet with and the rest (see lib/leads/names.ts). */
export function splitFullName(fullName: string | null | undefined): { first_name: string; last_name: string } {
  return splitName(fullName);
}

const PHONE_TOKENS = new Set(['phone', 'mobile', 'mob', 'whatsapp', 'tel', 'telephone', 'cell', 'contact', 'number', 'no', 'num', 'ph']);
const BACKUP_TOKENS = new Set(['alt', 'alternate', 'alternative', 'secondary', 'second', '2nd', 'backup', 'other', 'additional']);

/** Which of a lead's numbers a column holds: "Phone" 1, "Mobile No. 2" or "Alternate number" 2, "3rd phone" 3. */
export function detectPhoneSlot(header: string): 1 | 2 | 3 | 4 | 5 | null {
  const tokens = headerSlug(header)
    .replace(/([a-z])([1-5])(?=_|$)/g, '$1_$2')
    .split('_')
    .filter(Boolean);
  let slot = 1;
  let phone = false;
  let ranked = false;
  for (const t of tokens) {
    if (PHONE_TOKENS.has(t)) phone = true;
    else if (/^[1-5]$/.test(t)) (slot = Math.max(slot, Number(t))), (ranked = true);
    else if (BACKUP_TOKENS.has(t)) (slot = Math.max(slot, 2)), (ranked = true);
    else if (t === 'third' || t === '3rd') (slot = 3), (ranked = true);
    else if (t !== 'primary' && t !== 'main') return null;
  }
  // "Number" or "No" on its own says nothing; "Alternate number" and "Number 2" do
  const named = tokens.some((t) => PHONE_TOKENS.has(t) && !['number', 'no', 'num'].includes(t));
  if (!phone || (!named && !ranked)) return null;
  return slot as 1 | 2 | 3 | 4 | 5;
}

/**
 * Normalizes messy phone strings into E.164, using `defaultCountryCode` ("+91", "IN") when the country
 * code is omitted. See lib/leads/phone.ts for everything it reads.
 */
export function normalizeMessyPhone(
  raw: string | null | undefined,
  defaultCountryCode = '+91'
): { ok: true; e164: string; assumedCountry: boolean } | { ok: false; reason: string } {
  const read = readPhone(raw, defaultCountryCode);
  return read.ok ? { ok: true, e164: read.e164, assumedCountry: read.assumedCountry } : read;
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
