/**
 * Full Searchable IANA Timezone Catalog & Live Formatting Helpers (Slice 25A)
 */

export interface TimezoneOption {
  value: string;
  label: string;
  shortLabel: string;
  abbreviation: string;
  offsetLabel: string;
  searchText: string;
}

const FALLBACK_IANA_TIMEZONES: string[] = [
  'UTC',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Seoul',
  'Asia/Jakarta',
  'Asia/Bangkok',
  'Asia/Manila',
  'Asia/Riyadh',
  'Asia/Tel_Aviv',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Toronto',
  'America/Vancouver',
  'America/Sao_Paulo',
  'America/Mexico_City',
  'America/Bogota',
  'America/Argentina/Buenos_Aires',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Zurich',
  'Europe/Stockholm',
  'Europe/Warsaw',
  'Europe/Lisbon',
  'Europe/Istanbul',
  'Australia/Sydney',
  'Australia/Melbourne',
  'Australia/Perth',
  'Pacific/Auckland',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Africa/Cairo',
];

const EXTRA_SEARCH_ALIASES: Record<string, string> = {
  'Asia/Kolkata': 'India Mumbai Delhi Bangalore Chennai Hyderabad IST +5:30',
  'Asia/Calcutta': 'India Kolkata Mumbai IST',
  'America/New_York': 'USA US Eastern NYC Boston Miami EST EDT',
  'America/Chicago': 'USA US Central Dallas Austin Houston CST CDT',
  'America/Denver': 'USA US Mountain Denver Salt Lake MST MDT',
  'America/Los_Angeles': 'USA US Pacific San Francisco Seattle LA PST PDT',
  'Europe/London': 'UK United Kingdom England Britain GMT BST',
  'Europe/Berlin': 'Germany Frankfurt Munich Hamburg CET CEST',
  'Europe/Paris': 'France CET CEST',
  'Europe/Amsterdam': 'Netherlands Holland CET CEST',
  'Asia/Dubai': 'UAE Abu Dhabi GST',
  'Asia/Singapore': 'SG SGT',
  'Australia/Sydney': 'Australia NSW AEST AEDT',
};

const COMMON_ABBREVIATIONS: Record<string, string> = {
  'Asia/Kolkata': 'IST',
  'Asia/Calcutta': 'IST',
  'America/New_York': 'EST/EDT',
  'America/Chicago': 'CST/CDT',
  'America/Denver': 'MST/MDT',
  'America/Los_Angeles': 'PST/PDT',
  'Europe/London': 'GMT/BST',
  'Europe/Berlin': 'CET/CEST',
  'Europe/Paris': 'CET/CEST',
  'Europe/Amsterdam': 'CET/CEST',
  'Asia/Dubai': 'GST',
  'Asia/Singapore': 'SGT',
  'Asia/Tokyo': 'JST',
  'Australia/Sydney': 'AEST/AEDT',
  UTC: 'UTC',
};

let cachedTimezones: TimezoneOption[] | null = null;
let cachedZoneSet: Set<string> | null = null;

function getRawSupportedTimezones(): string[] {
  try {
    const fn = (Intl as any).supportedValuesOf;
    if (typeof fn === 'function') {
      const list = fn('timeZone');
      if (Array.isArray(list) && list.length > 0) {
        return list;
      }
    }
  } catch {
    // Fallback cleanly in older JS runtimes
  }
  return FALLBACK_IANA_TIMEZONES;
}

export function isValidIanaTimezone(tz: string | null | undefined): boolean {
  if (!tz || typeof tz !== 'string') return false;
  if (!cachedZoneSet) {
    cachedZoneSet = new Set(getRawSupportedTimezones());
  }
  if (cachedZoneSet.has(tz)) return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function getZoneMetadata(zone: string, refDate: Date): { abbr: string; offset: string } {
  try {
    const abbrParts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'short',
    }).formatToParts(refDate);
    const intlAbbr = abbrParts.find((p) => p.type === 'timeZoneName')?.value || zone;

    const gmtParts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'shortOffset',
    }).formatToParts(refDate);
    const rawGmt = gmtParts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+0';
    const offset = rawGmt.replace(/^GMT/, 'UTC') || 'UTC+0';

    const mappedAbbr = COMMON_ABBREVIATIONS[zone];
    const cleanIntl = intlAbbr === rawGmt || intlAbbr === offset ? '' : intlAbbr;
    const abbr = mappedAbbr || cleanIntl || offset;

    return { abbr, offset };
  } catch {
    return { abbr: zone, offset: 'UTC' };
  }
}

export function getAllTimezoneOptions(): TimezoneOption[] {
  if (cachedTimezones) return cachedTimezones;

  const refDate = new Date();
  const PRIORITY = [
    'Asia/Kolkata',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'Europe/London',
    'Europe/Berlin',
    'Europe/Paris',
    'Asia/Dubai',
    'Asia/Singapore',
    'Australia/Sydney',
    'UTC',
  ];
  const zones = Array.from(new Set([...PRIORITY, ...getRawSupportedTimezones()]));
  const priorityMap = new Map(PRIORITY.map((z, i) => [z, i]));

  zones.sort((a, b) => {
    const pa = priorityMap.get(a);
    const pb = priorityMap.get(b);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return a.localeCompare(b);
  });

  cachedTimezones = zones.map((zone) => {
    const { abbr, offset } = getZoneMetadata(zone, refDate);
    const cleanAbbr = abbr === offset ? offset : abbr;
    const shortLabel =
      cleanAbbr && cleanAbbr !== offset ? `${zone} (${cleanAbbr}, ${offset})` : `${zone} (${offset})`;
    const alias = EXTRA_SEARCH_ALIASES[zone] || '';
    return {
      value: zone,
      label: shortLabel,
      shortLabel,
      abbreviation: cleanAbbr,
      offsetLabel: offset,
      searchText: `${zone} ${zone.replace(/[/_]/g, ' ')} ${cleanAbbr} ${offset} ${alias}`.toLowerCase(),
    };
  });

  return cachedTimezones;
}

/** Browsers still report some cities by their old names. */
export const currentZoneName = (zone: string): string => (zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone);

export function formatTimezoneDisplay(zone: string | null | undefined): string {
  const tz = currentZoneName(zone && isValidIanaTimezone(zone) ? zone : 'Asia/Kolkata');
  const match = getAllTimezoneOptions().find((o) => o.value === tz);
  return match?.label || tz;
}

export function formatLiveClockInTimezone(
  timeZone: string | null | undefined,
  now: Date = new Date()
): string {
  const tz = timeZone && isValidIanaTimezone(timeZone) ? timeZone : 'Asia/Kolkata';
  try {
    return now.toLocaleString('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return now.toUTCString();
  }
}
