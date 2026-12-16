/**
 * Lead-level timezones.
 *
 * Works out which IANA timezone a lead lives in from what we know about them:
 * an explicit timezone, their city, state/province, country, a free-text
 * "location", or the country code of their phone number. Campaigns that turn on
 * "send in each lead's local time" use this to apply their send window and days
 * in the lead's own clock, falling back to the campaign timezone when unknown.
 */

import { isValidIanaTimezone } from './timezones';
import type { CampaignScheduleConfig } from './schedule-engine';

export type LeadTimezoneSource =
  | 'explicit' // given in the import, API or a custom field
  | 'manual' // set by a person in the app
  | 'city'
  | 'state'
  | 'country'
  | 'location'
  | 'phone';

export const LEAD_TIMEZONE_SOURCES: LeadTimezoneSource[] = [
  'explicit',
  'manual',
  'city',
  'state',
  'country',
  'location',
  'phone',
];

export interface LeadTimezoneResult {
  timezone: string;
  source: LeadTimezoneSource;
  /** ISO 3166-1 alpha-2 country code when one was recognised. */
  country: string | null;
}

/** Lead location columns added by migration 064. */
export const LEAD_LOCATION_COLUMNS = ['country', 'state', 'city', 'timezone', 'timezone_source'] as const;

// ---------------------------------------------------------------------------
// Reference data
// ---------------------------------------------------------------------------

/**
 * Country -> [primary timezone, extra names].
 * For countries that span several zones the primary is the zone most people
 * live in; city or state, when known, refines it.
 */
const COUNTRIES: Record<string, [string, string[]]> = {
  US: ['America/New_York', ['united states', 'united states of america', 'usa', 'u.s.', 'u.s.a.', 'america', 'us']],
  CA: ['America/Toronto', ['canada']],
  MX: ['America/Mexico_City', ['mexico', 'méxico']],
  BR: ['America/Sao_Paulo', ['brazil', 'brasil']],
  AR: ['America/Argentina/Buenos_Aires', ['argentina']],
  CL: ['America/Santiago', ['chile']],
  CO: ['America/Bogota', ['colombia']],
  PE: ['America/Lima', ['peru', 'perú']],
  VE: ['America/Caracas', ['venezuela']],
  EC: ['America/Guayaquil', ['ecuador']],
  UY: ['America/Montevideo', ['uruguay']],
  PY: ['America/Asuncion', ['paraguay']],
  BO: ['America/La_Paz', ['bolivia']],
  CR: ['America/Costa_Rica', ['costa rica']],
  PA: ['America/Panama', ['panama', 'panamá']],
  GT: ['America/Guatemala', ['guatemala']],
  DO: ['America/Santo_Domingo', ['dominican republic']],
  PR: ['America/Puerto_Rico', ['puerto rico']],
  JM: ['America/Jamaica', ['jamaica']],
  GB: ['Europe/London', ['united kingdom', 'uk', 'u.k.', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland', 'gb']],
  IE: ['Europe/Dublin', ['ireland', 'republic of ireland']],
  FR: ['Europe/Paris', ['france']],
  DE: ['Europe/Berlin', ['germany', 'deutschland']],
  NL: ['Europe/Amsterdam', ['netherlands', 'the netherlands', 'holland']],
  BE: ['Europe/Brussels', ['belgium']],
  LU: ['Europe/Luxembourg', ['luxembourg']],
  ES: ['Europe/Madrid', ['spain', 'españa']],
  PT: ['Europe/Lisbon', ['portugal']],
  IT: ['Europe/Rome', ['italy', 'italia']],
  CH: ['Europe/Zurich', ['switzerland']],
  AT: ['Europe/Vienna', ['austria']],
  SE: ['Europe/Stockholm', ['sweden']],
  NO: ['Europe/Oslo', ['norway']],
  DK: ['Europe/Copenhagen', ['denmark']],
  FI: ['Europe/Helsinki', ['finland']],
  IS: ['Atlantic/Reykjavik', ['iceland']],
  PL: ['Europe/Warsaw', ['poland']],
  CZ: ['Europe/Prague', ['czech republic', 'czechia']],
  SK: ['Europe/Bratislava', ['slovakia']],
  HU: ['Europe/Budapest', ['hungary']],
  RO: ['Europe/Bucharest', ['romania']],
  BG: ['Europe/Sofia', ['bulgaria']],
  GR: ['Europe/Athens', ['greece']],
  HR: ['Europe/Zagreb', ['croatia']],
  SI: ['Europe/Ljubljana', ['slovenia']],
  RS: ['Europe/Belgrade', ['serbia']],
  UA: ['Europe/Kyiv', ['ukraine']],
  EE: ['Europe/Tallinn', ['estonia']],
  LV: ['Europe/Riga', ['latvia']],
  LT: ['Europe/Vilnius', ['lithuania']],
  CY: ['Asia/Nicosia', ['cyprus']],
  MT: ['Europe/Malta', ['malta']],
  TR: ['Europe/Istanbul', ['turkey', 'türkiye', 'turkiye']],
  RU: ['Europe/Moscow', ['russia', 'russian federation']],
  IL: ['Asia/Jerusalem', ['israel']],
  AE: ['Asia/Dubai', ['united arab emirates', 'uae', 'u.a.e.', 'emirates']],
  SA: ['Asia/Riyadh', ['saudi arabia', 'ksa']],
  QA: ['Asia/Qatar', ['qatar']],
  KW: ['Asia/Kuwait', ['kuwait']],
  BH: ['Asia/Bahrain', ['bahrain']],
  OM: ['Asia/Muscat', ['oman']],
  JO: ['Asia/Amman', ['jordan']],
  LB: ['Asia/Beirut', ['lebanon']],
  EG: ['Africa/Cairo', ['egypt']],
  MA: ['Africa/Casablanca', ['morocco']],
  TN: ['Africa/Tunis', ['tunisia']],
  NG: ['Africa/Lagos', ['nigeria']],
  GH: ['Africa/Accra', ['ghana']],
  KE: ['Africa/Nairobi', ['kenya']],
  ET: ['Africa/Addis_Ababa', ['ethiopia']],
  TZ: ['Africa/Dar_es_Salaam', ['tanzania']],
  UG: ['Africa/Kampala', ['uganda']],
  RW: ['Africa/Kigali', ['rwanda']],
  ZA: ['Africa/Johannesburg', ['south africa']],
  IN: ['Asia/Kolkata', ['india', 'bharat']],
  PK: ['Asia/Karachi', ['pakistan']],
  BD: ['Asia/Dhaka', ['bangladesh']],
  LK: ['Asia/Colombo', ['sri lanka']],
  NP: ['Asia/Kathmandu', ['nepal']],
  CN: ['Asia/Shanghai', ['china', "people's republic of china", 'prc']],
  HK: ['Asia/Hong_Kong', ['hong kong']],
  TW: ['Asia/Taipei', ['taiwan']],
  JP: ['Asia/Tokyo', ['japan']],
  KR: ['Asia/Seoul', ['south korea', 'korea', 'republic of korea']],
  SG: ['Asia/Singapore', ['singapore']],
  MY: ['Asia/Kuala_Lumpur', ['malaysia']],
  TH: ['Asia/Bangkok', ['thailand']],
  VN: ['Asia/Ho_Chi_Minh', ['vietnam', 'viet nam']],
  PH: ['Asia/Manila', ['philippines']],
  ID: ['Asia/Jakarta', ['indonesia']],
  KZ: ['Asia/Almaty', ['kazakhstan']],
  AU: ['Australia/Sydney', ['australia']],
  NZ: ['Pacific/Auckland', ['new zealand']],
};

/** US states and territories -> zone. Keys are both two-letter codes and names. */
const US_STATES: Record<string, [string, string]> = {
  AL: ['alabama', 'America/Chicago'], AK: ['alaska', 'America/Anchorage'], AZ: ['arizona', 'America/Phoenix'],
  AR: ['arkansas', 'America/Chicago'], CA: ['california', 'America/Los_Angeles'], CO: ['colorado', 'America/Denver'],
  CT: ['connecticut', 'America/New_York'], DE: ['delaware', 'America/New_York'], DC: ['district of columbia', 'America/New_York'],
  FL: ['florida', 'America/New_York'], GA: ['georgia', 'America/New_York'], HI: ['hawaii', 'Pacific/Honolulu'],
  ID: ['idaho', 'America/Boise'], IL: ['illinois', 'America/Chicago'], IN: ['indiana', 'America/Indiana/Indianapolis'],
  IA: ['iowa', 'America/Chicago'], KS: ['kansas', 'America/Chicago'], KY: ['kentucky', 'America/New_York'],
  LA: ['louisiana', 'America/Chicago'], ME: ['maine', 'America/New_York'], MD: ['maryland', 'America/New_York'],
  MA: ['massachusetts', 'America/New_York'], MI: ['michigan', 'America/Detroit'], MN: ['minnesota', 'America/Chicago'],
  MS: ['mississippi', 'America/Chicago'], MO: ['missouri', 'America/Chicago'], MT: ['montana', 'America/Denver'],
  NE: ['nebraska', 'America/Chicago'], NV: ['nevada', 'America/Los_Angeles'], NH: ['new hampshire', 'America/New_York'],
  NJ: ['new jersey', 'America/New_York'], NM: ['new mexico', 'America/Denver'], NY: ['new york', 'America/New_York'],
  NC: ['north carolina', 'America/New_York'], ND: ['north dakota', 'America/Chicago'], OH: ['ohio', 'America/New_York'],
  OK: ['oklahoma', 'America/Chicago'], OR: ['oregon', 'America/Los_Angeles'], PA: ['pennsylvania', 'America/New_York'],
  RI: ['rhode island', 'America/New_York'], SC: ['south carolina', 'America/New_York'], SD: ['south dakota', 'America/Chicago'],
  TN: ['tennessee', 'America/Chicago'], TX: ['texas', 'America/Chicago'], UT: ['utah', 'America/Denver'],
  VT: ['vermont', 'America/New_York'], VA: ['virginia', 'America/New_York'], WA: ['washington', 'America/Los_Angeles'],
  WV: ['west virginia', 'America/New_York'], WI: ['wisconsin', 'America/Chicago'], WY: ['wyoming', 'America/Denver'],
  PR: ['puerto rico', 'America/Puerto_Rico'],
};

const CA_PROVINCES: Record<string, [string, string]> = {
  BC: ['british columbia', 'America/Vancouver'], AB: ['alberta', 'America/Edmonton'], SK: ['saskatchewan', 'America/Regina'],
  MB: ['manitoba', 'America/Winnipeg'], ON: ['ontario', 'America/Toronto'], QC: ['quebec', 'America/Toronto'],
  NB: ['new brunswick', 'America/Halifax'], NS: ['nova scotia', 'America/Halifax'], PE: ['prince edward island', 'America/Halifax'],
  NL: ['newfoundland and labrador', 'America/St_Johns'], YT: ['yukon', 'America/Whitehorse'],
  NT: ['northwest territories', 'America/Yellowknife'], NU: ['nunavut', 'America/Iqaluit'],
};

const AU_STATES: Record<string, [string, string]> = {
  NSW: ['new south wales', 'Australia/Sydney'], VIC: ['victoria', 'Australia/Melbourne'], QLD: ['queensland', 'Australia/Brisbane'],
  SA: ['south australia', 'Australia/Adelaide'], WA: ['western australia', 'Australia/Perth'], TAS: ['tasmania', 'Australia/Hobart'],
  ACT: ['australian capital territory', 'Australia/Sydney'], NT: ['northern territory', 'Australia/Darwin'],
};

/** Regions of other multi-zone countries, by name only. */
const OTHER_REGIONS: Record<string, Record<string, string>> = {
  BR: { amazonas: 'America/Manaus', 'mato grosso': 'America/Cuiaba', 'mato grosso do sul': 'America/Campo_Grande', acre: 'America/Rio_Branco', rondonia: 'America/Porto_Velho', 'rondônia': 'America/Porto_Velho', roraima: 'America/Boa_Vista' },
  MX: { 'baja california': 'America/Tijuana', sonora: 'America/Hermosillo', chihuahua: 'America/Chihuahua', sinaloa: 'America/Mazatlan', 'quintana roo': 'America/Cancun' },
  ID: { bali: 'Asia/Makassar', 'south sulawesi': 'Asia/Makassar', papua: 'Asia/Jayapura' },
};

/** Cities (lower-case) -> [zone, country]. Big cities, and enough to split multi-zone countries. */
const CITIES: Record<string, [string, string]> = {
  'new york': ['America/New_York', 'US'], 'new york city': ['America/New_York', 'US'], nyc: ['America/New_York', 'US'],
  boston: ['America/New_York', 'US'], miami: ['America/New_York', 'US'], atlanta: ['America/New_York', 'US'],
  philadelphia: ['America/New_York', 'US'], washington: ['America/New_York', 'US'], 'washington dc': ['America/New_York', 'US'],
  'washington, d.c.': ['America/New_York', 'US'], pittsburgh: ['America/New_York', 'US'], charlotte: ['America/New_York', 'US'],
  orlando: ['America/New_York', 'US'], tampa: ['America/New_York', 'US'], raleigh: ['America/New_York', 'US'],
  detroit: ['America/Detroit', 'US'], columbus: ['America/New_York', 'US'], cleveland: ['America/New_York', 'US'],
  chicago: ['America/Chicago', 'US'], dallas: ['America/Chicago', 'US'], houston: ['America/Chicago', 'US'],
  austin: ['America/Chicago', 'US'], 'san antonio': ['America/Chicago', 'US'], minneapolis: ['America/Chicago', 'US'],
  nashville: ['America/Chicago', 'US'], 'st. louis': ['America/Chicago', 'US'], 'saint louis': ['America/Chicago', 'US'],
  'kansas city': ['America/Chicago', 'US'], 'new orleans': ['America/Chicago', 'US'], milwaukee: ['America/Chicago', 'US'],
  denver: ['America/Denver', 'US'], boulder: ['America/Denver', 'US'], 'salt lake city': ['America/Denver', 'US'],
  phoenix: ['America/Phoenix', 'US'], scottsdale: ['America/Phoenix', 'US'], tucson: ['America/Phoenix', 'US'],
  'los angeles': ['America/Los_Angeles', 'US'], 'san francisco': ['America/Los_Angeles', 'US'], 'san jose': ['America/Los_Angeles', 'US'],
  'san diego': ['America/Los_Angeles', 'US'], seattle: ['America/Los_Angeles', 'US'], portland: ['America/Los_Angeles', 'US'],
  'las vegas': ['America/Los_Angeles', 'US'], 'palo alto': ['America/Los_Angeles', 'US'], 'mountain view': ['America/Los_Angeles', 'US'],
  oakland: ['America/Los_Angeles', 'US'], sacramento: ['America/Los_Angeles', 'US'], irvine: ['America/Los_Angeles', 'US'],
  'menlo park': ['America/Los_Angeles', 'US'], 'santa monica': ['America/Los_Angeles', 'US'], sunnyvale: ['America/Los_Angeles', 'US'],
  honolulu: ['Pacific/Honolulu', 'US'], anchorage: ['America/Anchorage', 'US'],
  toronto: ['America/Toronto', 'CA'], montreal: ['America/Toronto', 'CA'], 'montréal': ['America/Toronto', 'CA'],
  ottawa: ['America/Toronto', 'CA'], vancouver: ['America/Vancouver', 'CA'], calgary: ['America/Edmonton', 'CA'],
  edmonton: ['America/Edmonton', 'CA'], winnipeg: ['America/Winnipeg', 'CA'], halifax: ['America/Halifax', 'CA'],
  'mexico city': ['America/Mexico_City', 'MX'], 'ciudad de méxico': ['America/Mexico_City', 'MX'], guadalajara: ['America/Mexico_City', 'MX'],
  monterrey: ['America/Monterrey', 'MX'], tijuana: ['America/Tijuana', 'MX'], cancun: ['America/Cancun', 'MX'],
  'são paulo': ['America/Sao_Paulo', 'BR'], 'sao paulo': ['America/Sao_Paulo', 'BR'], 'rio de janeiro': ['America/Sao_Paulo', 'BR'],
  manaus: ['America/Manaus', 'BR'], 'buenos aires': ['America/Argentina/Buenos_Aires', 'AR'], santiago: ['America/Santiago', 'CL'],
  bogota: ['America/Bogota', 'CO'], 'bogotá': ['America/Bogota', 'CO'], lima: ['America/Lima', 'PE'],
  london: ['Europe/London', 'GB'], manchester: ['Europe/London', 'GB'], edinburgh: ['Europe/London', 'GB'],
  birmingham: ['Europe/London', 'GB'], dublin: ['Europe/Dublin', 'IE'], paris: ['Europe/Paris', 'FR'],
  berlin: ['Europe/Berlin', 'DE'], munich: ['Europe/Berlin', 'DE'], 'münchen': ['Europe/Berlin', 'DE'],
  hamburg: ['Europe/Berlin', 'DE'], frankfurt: ['Europe/Berlin', 'DE'], amsterdam: ['Europe/Amsterdam', 'NL'],
  rotterdam: ['Europe/Amsterdam', 'NL'], brussels: ['Europe/Brussels', 'BE'], madrid: ['Europe/Madrid', 'ES'],
  barcelona: ['Europe/Madrid', 'ES'], lisbon: ['Europe/Lisbon', 'PT'], rome: ['Europe/Rome', 'IT'], milan: ['Europe/Rome', 'IT'],
  zurich: ['Europe/Zurich', 'CH'], geneva: ['Europe/Zurich', 'CH'], vienna: ['Europe/Vienna', 'AT'],
  stockholm: ['Europe/Stockholm', 'SE'], oslo: ['Europe/Oslo', 'NO'], copenhagen: ['Europe/Copenhagen', 'DK'],
  helsinki: ['Europe/Helsinki', 'FI'], warsaw: ['Europe/Warsaw', 'PL'], prague: ['Europe/Prague', 'CZ'],
  budapest: ['Europe/Budapest', 'HU'], athens: ['Europe/Athens', 'GR'], istanbul: ['Europe/Istanbul', 'TR'],
  moscow: ['Europe/Moscow', 'RU'], 'saint petersburg': ['Europe/Moscow', 'RU'], novosibirsk: ['Asia/Novosibirsk', 'RU'],
  'tel aviv': ['Asia/Jerusalem', 'IL'], dubai: ['Asia/Dubai', 'AE'], 'abu dhabi': ['Asia/Dubai', 'AE'],
  riyadh: ['Asia/Riyadh', 'SA'], jeddah: ['Asia/Riyadh', 'SA'], doha: ['Asia/Qatar', 'QA'], cairo: ['Africa/Cairo', 'EG'],
  lagos: ['Africa/Lagos', 'NG'], nairobi: ['Africa/Nairobi', 'KE'], johannesburg: ['Africa/Johannesburg', 'ZA'],
  'cape town': ['Africa/Johannesburg', 'ZA'], mumbai: ['Asia/Kolkata', 'IN'], bombay: ['Asia/Kolkata', 'IN'],
  delhi: ['Asia/Kolkata', 'IN'], 'new delhi': ['Asia/Kolkata', 'IN'], bangalore: ['Asia/Kolkata', 'IN'],
  bengaluru: ['Asia/Kolkata', 'IN'], hyderabad: ['Asia/Kolkata', 'IN'], chennai: ['Asia/Kolkata', 'IN'],
  pune: ['Asia/Kolkata', 'IN'], kolkata: ['Asia/Kolkata', 'IN'], gurgaon: ['Asia/Kolkata', 'IN'], gurugram: ['Asia/Kolkata', 'IN'],
  noida: ['Asia/Kolkata', 'IN'], ahmedabad: ['Asia/Kolkata', 'IN'], karachi: ['Asia/Karachi', 'PK'], lahore: ['Asia/Karachi', 'PK'],
  dhaka: ['Asia/Dhaka', 'BD'], singapore: ['Asia/Singapore', 'SG'], 'kuala lumpur': ['Asia/Kuala_Lumpur', 'MY'],
  bangkok: ['Asia/Bangkok', 'TH'], jakarta: ['Asia/Jakarta', 'ID'], manila: ['Asia/Manila', 'PH'],
  'ho chi minh city': ['Asia/Ho_Chi_Minh', 'VN'], hanoi: ['Asia/Bangkok', 'VN'], 'hong kong': ['Asia/Hong_Kong', 'HK'],
  shanghai: ['Asia/Shanghai', 'CN'], beijing: ['Asia/Shanghai', 'CN'], shenzhen: ['Asia/Shanghai', 'CN'],
  taipei: ['Asia/Taipei', 'TW'], tokyo: ['Asia/Tokyo', 'JP'], osaka: ['Asia/Tokyo', 'JP'], seoul: ['Asia/Seoul', 'KR'],
  sydney: ['Australia/Sydney', 'AU'], melbourne: ['Australia/Melbourne', 'AU'], brisbane: ['Australia/Brisbane', 'AU'],
  perth: ['Australia/Perth', 'AU'], adelaide: ['Australia/Adelaide', 'AU'], canberra: ['Australia/Sydney', 'AU'],
  auckland: ['Pacific/Auckland', 'NZ'], wellington: ['Pacific/Auckland', 'NZ'],
};

/** Phone country calling codes for countries with one main zone (+1 and +7 are left out: too many zones). */
const CALLING_CODES: Record<string, string> = {
  '44': 'GB', '353': 'IE', '33': 'FR', '49': 'DE', '31': 'NL', '32': 'BE', '34': 'ES', '351': 'PT', '39': 'IT',
  '41': 'CH', '43': 'AT', '46': 'SE', '47': 'NO', '45': 'DK', '358': 'FI', '48': 'PL', '420': 'CZ', '36': 'HU',
  '40': 'RO', '30': 'GR', '90': 'TR', '972': 'IL', '971': 'AE', '966': 'SA', '974': 'QA', '965': 'KW', '973': 'BH',
  '968': 'OM', '20': 'EG', '234': 'NG', '254': 'KE', '27': 'ZA', '91': 'IN', '92': 'PK', '880': 'BD', '94': 'LK',
  '977': 'NP', '86': 'CN', '852': 'HK', '886': 'TW', '81': 'JP', '82': 'KR', '65': 'SG', '60': 'MY', '66': 'TH',
  '84': 'VN', '63': 'PH', '64': 'NZ', '57': 'CO', '51': 'PE', '54': 'AR', '56': 'CL', '380': 'UA',
};

/** Common abbreviations and labels people type instead of an IANA name. */
const TIMEZONE_ALIASES: Record<string, string> = {
  ist: 'Asia/Kolkata', 'india standard time': 'Asia/Kolkata', 'asia/calcutta': 'Asia/Kolkata',
  est: 'America/New_York', edt: 'America/New_York', et: 'America/New_York', eastern: 'America/New_York', 'eastern time': 'America/New_York', 'us/eastern': 'America/New_York',
  cst: 'America/Chicago', cdt: 'America/Chicago', ct: 'America/Chicago', central: 'America/Chicago', 'central time': 'America/Chicago', 'us/central': 'America/Chicago',
  mst: 'America/Denver', mdt: 'America/Denver', mt: 'America/Denver', mountain: 'America/Denver', 'mountain time': 'America/Denver', 'us/mountain': 'America/Denver',
  pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles', pt: 'America/Los_Angeles', pacific: 'America/Los_Angeles', 'pacific time': 'America/Los_Angeles', 'us/pacific': 'America/Los_Angeles',
  akst: 'America/Anchorage', hst: 'Pacific/Honolulu',
  gmt: 'Europe/London', bst: 'Europe/London', 'uk time': 'Europe/London',
  cet: 'Europe/Paris', cest: 'Europe/Paris', eet: 'Europe/Athens', eest: 'Europe/Athens',
  gst: 'Asia/Dubai', sgt: 'Asia/Singapore', jst: 'Asia/Tokyo', kst: 'Asia/Seoul', hkt: 'Asia/Hong_Kong',
  aest: 'Australia/Sydney', aedt: 'Australia/Sydney', awst: 'Australia/Perth', nzst: 'Pacific/Auckland', nzdt: 'Pacific/Auckland',
  utc: 'UTC', 'etc/utc': 'UTC', z: 'UTC',
};

/** Fractional UTC offsets that map to one well-known zone. */
const FRACTIONAL_OFFSETS: Record<string, string> = {
  '+5:30': 'Asia/Kolkata', '+5:45': 'Asia/Kathmandu', '+3:30': 'Asia/Tehran', '+6:30': 'Asia/Yangon',
  '+9:30': 'Australia/Adelaide', '-3:30': 'America/St_Johns', '+4:30': 'Asia/Kabul',
};

// ---------------------------------------------------------------------------
// Lookup indexes (built once)
// ---------------------------------------------------------------------------

function norm(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[,.;\s]+|[,.;\s]+$/g, '');
}

const countryByName = new Map<string, string>();
for (const [code, [, names]] of Object.entries(COUNTRIES)) {
  countryByName.set(code.toLowerCase(), code);
  for (const n of names) countryByName.set(n, code);
}
// Three-letter codes people commonly use.
for (const [alpha3, code] of Object.entries({
  usa: 'US', can: 'CA', gbr: 'GB', irl: 'IE', fra: 'FR', deu: 'DE', nld: 'NL', esp: 'ES', ita: 'IT', che: 'CH',
  swe: 'SE', nor: 'NO', dnk: 'DK', aus: 'AU', nzl: 'NZ', ind: 'IN', sgp: 'SG', are: 'AE', sau: 'SA', bra: 'BR',
  mex: 'MX', jpn: 'JP', chn: 'CN', kor: 'KR', zaf: 'ZA', isr: 'IL', pol: 'PL', prt: 'PT', bel: 'BE', aut: 'AT',
})) {
  if (!countryByName.has(alpha3)) countryByName.set(alpha3, code);
}

function regionIndex(table: Record<string, [string, string]>): Map<string, string> {
  const m = new Map<string, string>();
  for (const [code, [name, tz]] of Object.entries(table)) {
    m.set(code.toLowerCase(), tz);
    m.set(name, tz);
  }
  return m;
}
const usStateIndex = regionIndex(US_STATES);
const usStateNames = new Map(Object.values(US_STATES).map(([name, tz]) => [name, tz]));
const caProvinceIndex = regionIndex(CA_PROVINCES);
const auStateIndex = regionIndex(AU_STATES);

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

/** Recognises a country by ISO code, common three-letter code or name. Returns the ISO2 code. */
export function normalizeCountry(value: unknown): string | null {
  const n = norm(value);
  if (!n) return null;
  return countryByName.get(n) || countryByName.get(n.replace(/\./g, '')) || null;
}

/** Turns an IANA name, abbreviation or UTC offset into an IANA timezone. */
export function normalizeTimezoneInput(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw || raw.length > 64) return null;

  // Exact IANA name (case-sensitive), or a case-insensitive match against known names.
  if (raw.includes('/') && isValidIanaTimezone(raw)) {
    let canonical = raw;
    try {
      canonical = new Intl.DateTimeFormat('en-US', { timeZone: raw }).resolvedOptions().timeZone || raw;
    } catch {}
    return canonical === 'Asia/Calcutta' ? 'Asia/Kolkata' : canonical;
  }
  const lower = raw.toLowerCase();
  if (TIMEZONE_ALIASES[lower]) return TIMEZONE_ALIASES[lower];
  if (lower.includes('/')) {
    const fixed = raw
      .split('/')
      .map((p) => p.split('_').map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w)).join('_'))
      .join('/');
    if (isValidIanaTimezone(fixed)) return fixed;
  }
  if (raw.toUpperCase() === 'UTC') return 'UTC';

  // UTC / GMT offsets: "UTC+5:30", "GMT-5", "+02:00"
  const m = lower.replace(/\s+/g, '').match(/^(?:utc|gmt)?([+-])(\d{1,2})(?::?(\d{2}))?$/);
  if (m) {
    const sign = m[1];
    const hours = parseInt(m[2], 10);
    const mins = m[3] ? parseInt(m[3], 10) : 0;
    if (hours > 14 || mins >= 60) return null;
    if (mins === 0) {
      if (hours === 0) return 'UTC';
      // Etc/GMT names have the sign reversed: UTC+5 is Etc/GMT-5.
      const etc = `Etc/GMT${sign === '+' ? '-' : '+'}${hours}`;
      return isValidIanaTimezone(etc) ? etc : null;
    }
    return FRACTIONAL_OFFSETS[`${sign}${hours}:${String(mins).padStart(2, '0')}`] || null;
  }
  return null;
}

function stateTimezone(value: unknown, countryCode: string | null): { tz: string; country: string } | null {
  const n = norm(value);
  if (!n) return null;
  const tryIn = (code: string): string | null => {
    if (code === 'US') return usStateIndex.get(n) || null;
    if (code === 'CA') return caProvinceIndex.get(n) || null;
    if (code === 'AU') return auStateIndex.get(n) || null;
    return OTHER_REGIONS[code]?.[n] || null;
  };
  if (countryCode) {
    const tz = tryIn(countryCode);
    return tz ? { tz, country: countryCode } : null;
  }
  // No country: only accept full state/province names, plus two-letter US codes.
  if (usStateNames.has(n) || (n.length === 2 && usStateIndex.has(n))) return { tz: usStateIndex.get(n)!, country: 'US' };
  for (const [, [name, tz]] of Object.entries(CA_PROVINCES)) if (name === n) return { tz, country: 'CA' };
  for (const [, [name, tz]] of Object.entries(AU_STATES)) if (name === n) return { tz, country: 'AU' };
  return null;
}

function cityTimezone(value: unknown, countryCode: string | null): { tz: string; country: string } | null {
  const n = norm(value);
  if (!n) return null;
  const hit = CITIES[n];
  if (!hit) return null;
  const [tz, country] = hit;
  // A city name that belongs to another country than the one given (e.g. Perth, Scotland) is ignored.
  if (countryCode && countryCode !== country) return null;
  return { tz, country };
}

function countryTimezone(code: string | null): string | null {
  return code && COUNTRIES[code] ? COUNTRIES[code][0] : null;
}

function phoneCountry(phone: unknown): string | null {
  if (!phone) return null;
  const raw = String(phone).trim();
  if (!raw.startsWith('+') && !raw.startsWith('00')) return null;
  const digits = raw.replace(/^00/, '').replace(/[^\d]/g, '');
  for (const len of [3, 2]) {
    const code = CALLING_CODES[digits.slice(0, len)];
    if (code) return code;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Inference
// ---------------------------------------------------------------------------

export interface LeadLocationInput {
  timezone?: unknown;
  country?: unknown;
  state?: unknown;
  city?: unknown;
  location?: unknown;
  phone?: unknown;
}

/**
 * Infers a timezone from location facts, most specific first:
 * explicit timezone > city > state > country > free-text location > phone code.
 */
export function inferTimezone(input: LeadLocationInput): LeadTimezoneResult | null {
  const explicit = normalizeTimezoneInput(input.timezone);
  const country = normalizeCountry(input.country);
  if (explicit) return { timezone: explicit, source: 'explicit', country };

  const city = cityTimezone(input.city, country);
  if (city) return { timezone: city.tz, source: 'city', country: city.country };

  const state = stateTimezone(input.state, country);
  if (state) return { timezone: state.tz, source: 'state', country: state.country };

  const countryTz = countryTimezone(country);
  if (countryTz) return { timezone: countryTz, source: 'country', country };

  const loc = inferFromLocationText(input.location);
  if (loc) return loc;

  const phoneCode = phoneCountry(input.phone);
  const phoneTz = countryTimezone(phoneCode);
  if (phoneTz) return { timezone: phoneTz, source: 'phone', country: phoneCode };

  return null;
}

/** Reads "San Francisco, CA", "London, UK", "Bengaluru, Karnataka, India", "Germany". */
export function inferFromLocationText(value: unknown): LeadTimezoneResult | null {
  const text = norm(value);
  if (!text) return null;
  const tz = normalizeTimezoneInput(text);
  if (tz) return { timezone: tz, source: 'location', country: null };

  const parts = text.split(/\s*[,|;/]\s*|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  const last = parts[parts.length - 1];
  // "San Francisco, CA" / "Atlanta, GA": a two-letter US state code after a place
  // name means the US, not Canada or Gabon.
  if (parts.length > 1 && last.length === 2 && usStateIndex.has(last)) {
    for (const part of parts.slice(0, -1)) {
      const city = cityTimezone(part, 'US');
      if (city) return { timezone: city.tz, source: 'location', country: 'US' };
    }
    return { timezone: usStateIndex.get(last)!, source: 'location', country: 'US' };
  }
  let country: string | null = null;
  for (let i = parts.length - 1; i >= 0 && !country; i--) country = normalizeCountry(parts[i]);

  for (const part of parts) {
    const city = cityTimezone(part, country);
    if (city) return { timezone: city.tz, source: 'location', country: city.country };
  }
  // Only use state codes after the first part ("Paris, TX" yes, "CA" alone as country Canada).
  for (const part of parts.slice(parts.length > 1 ? 1 : 0)) {
    const st = stateTimezone(part, country);
    if (st) return { timezone: st.tz, source: 'location', country: st.country };
  }
  const countryTz = countryTimezone(country);
  if (countryTz) return { timezone: countryTz, source: 'location', country };
  return null;
}

const TIMEZONE_KEYS = ['timezone', 'time_zone', 'tz', 'lead_timezone', 'local_timezone'];
const COUNTRY_KEYS = ['country', 'country_code', 'country_name', 'person_country', 'company_country', 'hq_country'];
const STATE_KEYS = ['state', 'region', 'province', 'state_province', 'person_state', 'company_state'];
const CITY_KEYS = ['city', 'person_city', 'town', 'company_city'];
const LOCATION_KEYS = ['location', 'person_location', 'address', 'company_location', 'hq_location'];

function plainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function pickKey(sources: Record<string, unknown>[], keys: string[]): unknown {
  for (const key of keys) {
    for (const src of sources) {
      for (const [k, v] of Object.entries(src)) {
        if (k.toLowerCase().replace(/[\s-]+/g, '_') === key && v !== null && v !== undefined && String(v).trim() !== '') {
          return v;
        }
      }
    }
  }
  return undefined;
}

/** Location facts gathered from a lead's columns, custom fields and custom variables. */
export function collectLeadLocation(lead: Record<string, any> | null | undefined): LeadLocationInput {
  if (!lead) return {};
  const extras = [plainObject(lead.custom_fields), plainObject(lead.custom_variables)];
  const pick = (column: string, keys: string[]) => {
    const v = lead[column];
    if (v !== null && v !== undefined && String(v).trim() !== '') return v;
    return pickKey(extras, keys);
  };
  return {
    timezone: pickKey(extras, TIMEZONE_KEYS),
    country: pick('country', COUNTRY_KEYS),
    state: pick('state', STATE_KEYS),
    city: pick('city', CITY_KEYS),
    location: pickKey(extras, LOCATION_KEYS),
    phone: lead.phone,
  };
}

/**
 * The timezone to use for a lead: the stored `leads.timezone` when valid,
 * otherwise whatever can be inferred from its data. Null when unknown.
 */
export function resolveLeadTimezone(lead: Record<string, any> | null | undefined): LeadTimezoneResult | null {
  if (!lead) return null;
  if (lead.timezone && isValidIanaTimezone(lead.timezone)) {
    const source = LEAD_TIMEZONE_SOURCES.includes(lead.timezone_source) ? lead.timezone_source : 'explicit';
    return { timezone: lead.timezone, source, country: normalizeCountry(lead.country) };
  }
  return inferTimezone(collectLeadLocation(lead));
}

// ---------------------------------------------------------------------------
// Writing lead rows
// ---------------------------------------------------------------------------

function cleanText(value: unknown, max = 120): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

/**
 * Adds country/state/city/timezone/timezone_source to a lead row about to be
 * written, from the submitted item (top-level fields first, then its custom
 * fields/variables). Leaves them out when the item has no location facts, so a
 * merge with the stored lead keeps what is already there.
 */
export function withLeadLocationFields<T extends Record<string, any>>(row: T, item: Record<string, any> = row): T {
  const facts = collectLeadLocation({
    ...item,
    custom_fields: { ...plainObject(row.custom_fields), ...plainObject(item.custom_fields) },
    custom_variables: { ...plainObject(row.custom_variables), ...plainObject(item.custom_variables) },
  });
  // A top-level "timezone" on the item counts as explicit.
  if (item.timezone !== undefined && item.timezone !== null && String(item.timezone).trim() !== '') {
    facts.timezone = item.timezone;
  }
  const out: Record<string, any> = { ...row };
  const country = normalizeCountry(facts.country);
  const countryText = cleanText(facts.country, 80);
  if (countryText) out.country = country || countryText;
  const state = cleanText(facts.state);
  if (state) out.state = state;
  const city = cleanText(facts.city);
  if (city) out.city = city;

  const inferred = inferTimezone(facts);
  if (inferred) {
    out.timezone = inferred.timezone;
    out.timezone_source = inferred.source;
    if (!out.country && inferred.country) out.country = inferred.country;
  }
  return out as T;
}

/** True when a PostgREST/Postgres error says a column is missing (migration not applied yet). */
export function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  return code === '42703' || code === 'PGRST204' || /column .* (does not exist|not find)|Could not find the .* column/i.test(String(err.message || ''));
}

/** Drops the 064 location columns from rows, for databases that don't have them yet. */
export function stripLeadLocationColumns<T extends Record<string, any>>(rows: T[]): T[] {
  return rows.map((r) => {
    const copy: Record<string, any> = { ...r };
    for (const c of LEAD_LOCATION_COLUMNS) delete copy[c];
    return copy as T;
  });
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

/**
 * The schedule to use for one lead. Campaigns with `send_in_lead_timezone`
 * apply their window and days in the lead's timezone when it is known;
 * everything else uses the campaign timezone.
 */
export function scheduleForLead(
  campaign: {
    timezone?: string | null;
    send_days?: string[] | null;
    send_window_start?: string | null;
    send_window_end?: string | null;
    send_in_lead_timezone?: boolean | null;
  },
  lead: Record<string, any> | null | undefined
): CampaignScheduleConfig & { usesLeadTimezone: boolean } {
  const base: CampaignScheduleConfig = {
    timezone: campaign.timezone && isValidIanaTimezone(campaign.timezone) ? campaign.timezone : 'Asia/Kolkata',
    send_days: campaign.send_days && campaign.send_days.length > 0 ? campaign.send_days : ['mon', 'tue', 'wed', 'thu', 'fri'],
    send_window_start: campaign.send_window_start || '09:00',
    send_window_end: campaign.send_window_end || '17:00',
  };
  if (campaign.send_in_lead_timezone !== true) return { ...base, usesLeadTimezone: false };
  const resolved = resolveLeadTimezone(lead);
  if (!resolved) return { ...base, usesLeadTimezone: false };
  return { ...base, timezone: resolved.timezone, usesLeadTimezone: true };
}

/** A short human label for how a lead's timezone was found. */
export function describeTimezoneSource(source: LeadTimezoneSource | string | null | undefined): string {
  switch (source) {
    case 'manual': return 'set by you';
    case 'explicit': return 'from the lead data';
    case 'city': return 'from city';
    case 'state': return 'from state/region';
    case 'country': return 'from country';
    case 'location': return 'from location';
    case 'phone': return 'from phone number';
    default: return 'unknown';
  }
}
