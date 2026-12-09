/**
 * Hunter V2 Discover industry taxonomy & synonym normalization.
 * Verified against live `POST https://api.hunter.io/v2/discover` accepted industry names.
 */

export const STATIC_HUNTER_INDUSTRIES = [
  'IT Services and IT Consulting',
  'Software Development',
  'Technology, Information and Internet',
  'Computer and Network Security',
  'Real Estate',
  'Construction',
  'Manufacturing',
  'Financial Services',
  'Banking',
  'Insurance',
  'Human Resources Services',
  'Staffing and Recruiting',
  'Advertising Services',
  'Marketing Services',
  'Hospitals and Health Care',
  'Medical Equipment Manufacturing',
  'Biotechnology Research',
  'Higher Education',
  'Education',
  'E-Learning Providers',
  'Retail',
  'Telecommunications',
  'Transportation, Logistics, Supply Chain and Storage',
  'Legal Services',
  'Accounting',
  'Business Consulting and Services',
  'Hospitality',
  'Food and Beverage Services',
  'Non-profit Organizations',
  'Government Administration',
] as const;

const HUNTER_INDUSTRY_SYNONYMS: Record<string, string> = {
  it: 'IT Services and IT Consulting',
  'i.t.': 'IT Services and IT Consulting',
  'it services': 'IT Services and IT Consulting',
  'it consulting': 'IT Services and IT Consulting',
  'information technology': 'IT Services and IT Consulting',
  'information technology & services': 'IT Services and IT Consulting',
  'information technology and services': 'IT Services and IT Consulting',
  'it services and it consulting': 'IT Services and IT Consulting',
  tech: 'Technology, Information and Internet',
  technology: 'Technology, Information and Internet',
  internet: 'Technology, Information and Internet',
  saas: 'Software Development',
  software: 'Software Development',
  'computer software': 'Software Development',
  'software development': 'Software Development',
  cybersecurity: 'Computer and Network Security',
  security: 'Computer and Network Security',
  realestate: 'Real Estate',
  'real estate': 'Real Estate',
  proptech: 'Real Estate',
  construction: 'Construction',
  manufacturing: 'Manufacturing',
  fintech: 'Financial Services',
  finance: 'Financial Services',
  'financial services': 'Financial Services',
  banking: 'Banking',
  insurance: 'Insurance',
  hr: 'Human Resources Services',
  'human resources': 'Human Resources Services',
  'human resources services': 'Human Resources Services',
  recruiting: 'Staffing and Recruiting',
  staffing: 'Staffing and Recruiting',
  marketing: 'Marketing Services',
  'marketing services': 'Marketing Services',
  advertising: 'Advertising Services',
  'marketing and advertising': 'Advertising Services',
  healthcare: 'Hospitals and Health Care',
  'health care': 'Hospitals and Health Care',
  'hospital & health care': 'Hospitals and Health Care',
  healthtech: 'Hospitals and Health Care',
  biotech: 'Biotechnology Research',
  biotechnology: 'Biotechnology Research',
  education: 'Education',
  edtech: 'E-Learning Providers',
  'higher education': 'Higher Education',
  retail: 'Retail',
  ecommerce: 'Retail',
  'e-commerce': 'Retail',
  telecom: 'Telecommunications',
  telecommunications: 'Telecommunications',
  logistics: 'Transportation, Logistics, Supply Chain and Storage',
  'supply chain': 'Transportation, Logistics, Supply Chain and Storage',
  legal: 'Legal Services',
  accounting: 'Accounting',
  consulting: 'Business Consulting and Services',
  hospitality: 'Hospitality',
  nonprofit: 'Non-profit Organizations',
  'non-profit': 'Non-profit Organizations',
  government: 'Government Administration',
};

let cachedTaxonomy: { values: Map<string, string>; expiresAt: number } | null = null;
const TAXONOMY_TTL_MS = 24 * 60 * 60 * 1000;

function buildStaticTaxonomyMap(): Map<string, string> {
  const m = new Map<string, string>();
  for (const ind of STATIC_HUNTER_INDUSTRIES) {
    m.set(ind.toLowerCase(), ind);
  }
  return m;
}

export async function getHunterIndustriesTaxonomy(fetchFn: typeof fetch = fetch): Promise<Map<string, string>> {
  const now = Date.now();
  if (cachedTaxonomy && cachedTaxonomy.expiresAt > now) {
    return cachedTaxonomy.values;
  }

  const values = buildStaticTaxonomyMap();
  try {
    const res = await fetchFn('https://hunter.io/api/industries.json', {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const list = Array.isArray(json)
        ? json
        : Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.industries)
        ? json.industries
        : [];
      for (const item of list) {
        const name = typeof item === 'string' ? item.trim() : typeof item?.name === 'string' ? item.name.trim() : '';
        if (name) values.set(name.toLowerCase(), name);
      }
    }
  } catch {
    // Graceful static bundled fallback
  }

  cachedTaxonomy = { values, expiresAt: now + TAXONOMY_TTL_MS };
  return values;
}

export function resolveHunterIndustriesSync(
  industries: string[] | undefined,
  taxonomyMap: Map<string, string> = buildStaticTaxonomyMap()
): {
  mappedIndustries: string[];
  fallbackKeywords: string[];
  adaptationNotes: string[];
} {
  if (!industries || industries.length === 0) {
    return { mappedIndustries: [], fallbackKeywords: [], adaptationNotes: [] };
  }

  const mappedIndustries: string[] = [];
  const fallbackKeywords: string[] = [];
  const adaptationNotes: string[] = [];

  for (const raw of industries) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();

    const synonym = HUNTER_INDUSTRY_SYNONYMS[lower];
    const candidate = synonym || cleaned;
    const canonicalMatch = taxonomyMap.get(candidate.toLowerCase()) || taxonomyMap.get(lower);

    if (canonicalMatch) {
      if (!mappedIndustries.includes(canonicalMatch)) mappedIndustries.push(canonicalMatch);
      if (canonicalMatch.toLowerCase() !== lower) {
        adaptationNotes.push(`Mapped "${cleaned}" -> "${canonicalMatch}"`);
      }
    } else {
      fallbackKeywords.push(cleaned);
      adaptationNotes.push(`Moved unmapped industry "${cleaned}" to keywords`);
    }
  }

  return { mappedIndustries, fallbackKeywords, adaptationNotes };
}

const VALID_HUNTER_DEPARTMENTS = new Set([
  'executive',
  'it',
  'finance',
  'management',
  'sales',
  'legal',
  'support',
  'hr',
  'marketing',
  'communication',
  'operations',
]);

/**
 * Maps explicit departments or job titles (e.g. "HR", "Founder", "Sales", "IT")
 * to Hunter's valid `department` filter enum.
 */
export function mapTitlesAndDeptsToHunterDepartments(
  departments?: string[],
  titles?: string[]
): string[] | undefined {
  const out = new Set<string>();

  for (const raw of departments || []) {
    const clean = raw.trim().toLowerCase();
    if (VALID_HUNTER_DEPARTMENTS.has(clean)) out.add(clean);
  }

  for (const t of [...(departments || []), ...(titles || [])]) {
    const lower = t.trim().toLowerCase();
    if (!lower) continue;
    if (/\b(hr|human resource|people|talent|recruit)/.test(lower)) out.add('hr');
    if (/\b(sales|bdr|sdr|account executive|revenue|business development)\b/.test(lower)) out.add('sales');
    if (/\b(marketing|growth|demand|brand|seo|content)\b/.test(lower)) out.add('marketing');
    if (/\b(engineer|developer|software|it|tech|devops|cto|cio|data|product)\b/.test(lower)) out.add('it');
    if (/\b(ceo|founder|co-founder|owner|president|managing director|chief|c-suite|cfo|coo)\b/.test(lower))
      out.add('executive');
    if (/\b(finance|accounting|controller|treasur|cfo)\b/.test(lower)) out.add('finance');
    if (/\b(legal|counsel|attorney|compliance)\b/.test(lower)) out.add('legal');
    if (/\b(operations|coo|supply chain|logistics)\b/.test(lower)) out.add('operations');
    if (/\b(support|customer success|service)\b/.test(lower)) out.add('support');
  }

  return out.size > 0 ? Array.from(out) : undefined;
}

