const ACRONYMS = new Set([
  'CEO',
  'CTO',
  'CFO',
  'COO',
  'CMO',
  'CIO',
  'CISO',
  'CRO',
  'CSO',
  'CHRO',
  'VP',
  'SVP',
  'EVP',
  'AVP',
  'HR',
  'IT',
  'AI',
  'ML',
  'UI',
  'UX',
  'QA',
  'PR',
  'R&D',
  'B2B',
  'B2C',
  'SaaS',
  'GM',
  'MD',
  'UG',
  'GmbH',
  'AG',
  'KG',
  'SE',
  'SA',
  'SARL',
  'LLP',
  'LLC',
  'LP',
  'INC',
  'LTD',
  'PLC',
  'US',
  'USA',
  'UK',
  'EU',
  'UAE',
]);

const LOWER_CONNECTORS = new Set([
  'of',
  'and',
  'or',
  'for',
  'in',
  'at',
  'on',
  'to',
  'am',
  'an',
  'der',
  'die',
  'das',
  'von',
  'van',
  'de',
  'la',
  'le',
  'und',
  '&',
]);

const COUNTRY_CODE_MAP: Array<[RegExp, string]> = [
  [/\b(toronto|canada|vancouver|montreal|ottawa|calgary)\b/i, 'CA'],
  [/\b(london|uk|united kingdom|manchester|birmingham|england|scotland)\b/i, 'GB'],
  [/\b(india|bangalore|bengaluru|mumbai|delhi|hyderabad|pune|chennai)\b/i, 'IN'],
  [/\b(us|usa|united states|new york|san francisco|austin|california|texas|chicago|miami|seattle|boston)\b/i, 'US'],
  [/\b(australia|sydney|melbourne|brisbane)\b/i, 'AU'],
  [/\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf)\b/i, 'DE'],
  [/\b(france|paris|lyon)\b/i, 'FR'],
  [/\b(netherlands|amsterdam|rotterdam)\b/i, 'NL'],
  [/\b(spain|madrid|barcelona)\b/i, 'ES'],
  [/\b(italy|milan|rome)\b/i, 'IT'],
  [/\b(switzerland|zurich|zürich|geneva)\b/i, 'CH'],
  [/\b(austria|vienna|wien)\b/i, 'AT'],
  [/\b(sweden|stockholm)\b/i, 'SE'],
  [/\b(ireland|dublin)\b/i, 'IE'],
  [/\b(singapore)\b/i, 'SG'],
  [/\b(uae|united arab emirates|dubai|abu dhabi)\b/i, 'AE'],
];

/**
 * Strictly returns a trimmed non-empty string, rejecting booleans, numbers, objects,
 * and literal "true"/"false" strings leaked by obfuscated provider responses.
 */
export function asCleanString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === 'true' || lower === 'false' || lower === 'null' || lower === 'undefined') {
    return undefined;
  }
  return trimmed;
}

export function normalizeExternalUrl(raw: unknown): string | undefined {
  const s = asCleanString(raw);
  if (!s) return undefined;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.includes('.')) return `https://${s.replace(/^\/+/, '')}`;
  return undefined;
}

export function extractDomainFromUrlOrEmail(rawUrl?: unknown, email = ''): string {
  const cleanUrl = asCleanString(rawUrl);
  if (cleanUrl) {
    try {
      const normalized = cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`;
      return new URL(normalized).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return cleanUrl.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0].toLowerCase();
    }
  }
  const at = email.indexOf('@');
  return at !== -1 ? email.slice(at + 1).toLowerCase() : '';
}

function preserveAcronymCase(token: string, isFirst: boolean): string {
  const exactAcronym = Array.from(ACRONYMS).find((a) => a.toLowerCase() === token.toLowerCase());
  if (exactAcronym) return exactAcronym;

  const lower = token.toLowerCase();
  if (!isFirst && LOWER_CONNECTORS.has(lower)) return lower;

  // Handle hyphenated/slashed compounds safely including Unicode umlauts/accents
  if (token.includes('-')) {
    return token
      .split('-')
      .map((part, idx) => preserveAcronymCase(part, isFirst && idx === 0))
      .join('-');
  }
  if (token.includes('/')) {
    return token
      .split('/')
      .map((part, idx) => preserveAcronymCase(part, isFirst && idx === 0))
      .join('/');
  }

  const chars = Array.from(lower);
  if (chars.length === 0) return token;
  chars[0] = chars[0].toLocaleUpperCase();
  return chars.join('');
}

/**
 * Title-cases lowercase provider text (e.g., PDL's "frank hübecker" -> "Frank Hübecker")
 * while preserving acronyms (CEO, HR, IT, GmbH, AG, SaaS) and lowercase connectors.
 */
export function toSmartTitleCase(raw: unknown): string {
  const s = asCleanString(raw);
  if (!s) return '';
  // If string already contains deliberate mixed case (not all lower or all upper), preserve it unless mostly lowercase
  const hasUpper = /[A-ZÄÖÜ]/.test(s);
  const isAllUpper = s === s.toUpperCase() && s.length > 4;
  if (hasUpper && !isAllUpper) return s;

  const words = s.split(/\s+/);
  return words.map((word, idx) => preserveAcronymCase(word, idx === 0)).join(' ');
}

export function mapLocationToCountryCode(rawLocation: string): string | null {
  const lower = rawLocation.trim().toLowerCase();
  if (!lower) return null;
  for (const [pattern, code] of COUNTRY_CODE_MAP) {
    if (pattern.test(lower)) return code;
  }
  if (/^[a-z]{2}$/.test(lower)) return lower.toUpperCase();
  return null;
}
