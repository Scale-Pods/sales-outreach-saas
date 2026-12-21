/**
 * Sending-domain checks for the deliverability agent: SPF, DKIM, DMARC and
 * domain blocklists. Everything that reads DNS takes the resolver as an
 * argument so the rules can be tested without the network.
 */

export type CheckSeverity = 'warning' | 'critical';

export interface DomainCheckFinding {
  severity: CheckSeverity;
  category: 'dns' | 'blacklist';
  title: string;
  description: string;
}

export interface DnsResolvers {
  resolveTxt: (host: string) => Promise<string[][]>;
  resolve4: (host: string) => Promise<string[]>;
}

export interface DomainAccountHint {
  esp_type?: string | null;
  provider?: string | null;
  dkim_selector?: string | null;
}

export interface DomainCheckResult {
  domain: string;
  spf: 'ok' | 'missing' | 'problem' | 'unknown';
  dkim: 'ok' | 'missing' | 'unknown';
  dkimSelector: string | null;
  dmarc: 'ok' | 'missing' | 'problem' | 'unknown';
  dmarcPolicy: string | null;
  blocklistedOn: string[];
  blocklistsUnchecked: string[];
  signalsChecked: number;
  findings: DomainCheckFinding[];
}

/** Free-mail and test domains: the inbox owner can't change their DNS, so skip them. */
export const SHARED_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'zoho.com',
  'ethereal.email',
  'example.com',
]);

export const COMMON_DKIM_SELECTORS = [
  'google',
  'selector1',
  'selector2',
  'default',
  'k1',
  'k2',
  's1',
  's2',
  'dkim',
  'mail',
  'smtp',
  'mxvault',
  '20230601',
  '20210112',
];

function txtStrings(records: string[][]): string[] {
  return (records || []).map((chunks) => chunks.join('').trim()).filter(Boolean);
}

function isDnsNotFound(err: any): boolean {
  return err?.code === 'ENOTFOUND' || err?.code === 'ENODATA' || err?.code === 'NXDOMAIN';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** TXT lookup that tells "no record" apart from "couldn't ask". */
async function lookupTxt(
  resolvers: DnsResolvers,
  host: string,
  ms = 2500
): Promise<{ ok: true; records: string[] } | { ok: false }> {
  try {
    const recs = await withTimeout(resolvers.resolveTxt(host), ms);
    return { ok: true, records: txtStrings(recs) };
  } catch (err) {
    if (isDnsNotFound(err)) return { ok: true, records: [] };
    return { ok: false };
  }
}

function espOf(a: DomainAccountHint): 'google' | 'microsoft' | 'other' {
  const raw = `${a.esp_type || ''} ${a.provider || ''}`.toLowerCase();
  if (/google|gmail|workspace/.test(raw)) return 'google';
  if (/microsoft|outlook|office|m365|azure/.test(raw)) return 'microsoft';
  return 'other';
}

// ---------------------------------------------------------------- SPF

const SPF_LOOKUP_MECHANISM = /^[+\-~?]?(include:|a(?::|\/|$)|mx(?::|\/|$)|ptr(?::|$)|exists:)/i;

export function analyzeSpf(
  domain: string,
  txtRecords: string[],
  accounts: DomainAccountHint[] = [],
  dkimFound = true
): { status: DomainCheckResult['spf']; findings: DomainCheckFinding[] } {
  const spfRecords = txtRecords.filter((t) => /^v=spf1(\s|$)/i.test(t));
  const findings: DomainCheckFinding[] = [];

  if (spfRecords.length === 0) {
    findings.push({
      severity: dkimFound ? 'warning' : 'critical',
      category: 'dns',
      title: `No SPF record on ${domain}`,
      description: dkimFound
        ? `${domain} has no SPF record, so receivers can't confirm your inboxes may send for it. Add one TXT record starting with v=spf1 that lists your mail provider.`
        : `${domain} has no SPF record and no DKIM key we could find, so its mail isn't authenticated and is likely to land in spam or be rejected. Add SPF and turn on DKIM with your mail provider.`,
    });
    return { status: 'missing', findings };
  }

  if (spfRecords.length > 1) {
    findings.push({
      severity: 'critical',
      category: 'dns',
      title: `More than one SPF record on ${domain}`,
      description: `${domain} has ${spfRecords.length} SPF records. Receivers treat that as an SPF failure for every email. Merge them into one TXT record starting with v=spf1.`,
    });
    return { status: 'problem', findings };
  }

  const record = spfRecords[0];
  const terms = record.split(/\s+/).slice(1).filter(Boolean);
  const allTerm = terms.find((t) => /^[+\-~?]?all$/i.test(t));
  const hasRedirect = terms.some((t) => /^redirect=/i.test(t));

  if (allTerm && /^\+?all$/i.test(allTerm)) {
    findings.push({
      severity: 'critical',
      category: 'dns',
      title: `SPF on ${domain} lets anyone send`,
      description: `The SPF record on ${domain} ends in "${allTerm}", which approves mail from any server. Spam filters distrust this. Change it to "~all" or "-all".`,
    });
  } else if ((allTerm && /^\?all$/i.test(allTerm)) || (!allTerm && !hasRedirect)) {
    findings.push({
      severity: 'warning',
      category: 'dns',
      title: `SPF on ${domain} doesn't reject other senders`,
      description: `The SPF record on ${domain} ${allTerm ? 'ends in "?all"' : 'has no "all" rule'}, so it gives receivers no verdict for unknown servers. End it with "~all" or "-all".`,
    });
  }

  const lookups = terms.filter((t) => SPF_LOOKUP_MECHANISM.test(t) || /^redirect=/i.test(t)).length;
  if (lookups > 10) {
    findings.push({
      severity: 'critical',
      category: 'dns',
      title: `SPF on ${domain} needs too many DNS lookups`,
      description: `The SPF record on ${domain} has ${lookups} lookups before counting nested includes. Over 10 makes SPF fail. Remove providers you no longer use.`,
    });
  }

  if (!hasRedirect) {
    const esps = new Set(accounts.map(espOf));
    const lower = record.toLowerCase();
    const missing: string[] = [];
    if (esps.has('google') && !lower.includes('_spf.google.com')) missing.push('Google (include:_spf.google.com)');
    if (esps.has('microsoft') && !lower.includes('spf.protection.outlook.com'))
      missing.push('Microsoft (include:spf.protection.outlook.com)');
    if (missing.length > 0) {
      findings.push({
        severity: 'warning',
        category: 'dns',
        title: `SPF on ${domain} may not list your mail provider`,
        description: `Inboxes on ${domain} send through ${missing.join(' and ')}, but the SPF record doesn't include it. Add it unless a flattening service already covers it.`,
      });
    }
  }

  return { status: findings.length ? 'problem' : 'ok', findings };
}

// ---------------------------------------------------------------- DMARC

export function analyzeDmarc(
  domain: string,
  txtRecords: string[]
): { status: DomainCheckResult['dmarc']; policy: string | null; findings: DomainCheckFinding[] } {
  const records = txtRecords.filter((t) => /^v=DMARC1(\s*;|\s*$)/i.test(t));
  if (records.length === 0) {
    return {
      status: 'missing',
      policy: null,
      findings: [
        {
          severity: 'warning',
          category: 'dns',
          title: `No DMARC record on ${domain}`,
          description: `Gmail and Yahoo expect a DMARC record from anyone sending at volume. Add a TXT record at _dmarc.${domain}, for example "v=DMARC1; p=none; rua=mailto:you@${domain}".`,
        },
      ],
    };
  }
  if (records.length > 1) {
    return {
      status: 'problem',
      policy: null,
      findings: [
        {
          severity: 'warning',
          category: 'dns',
          title: `More than one DMARC record on ${domain}`,
          description: `_dmarc.${domain} has ${records.length} DMARC records, so receivers ignore all of them. Keep one.`,
        },
      ],
    };
  }
  const tags = new Map<string, string>();
  for (const part of records[0].split(';')) {
    const [k, ...rest] = part.split('=');
    if (k && rest.length) tags.set(k.trim().toLowerCase(), rest.join('=').trim().toLowerCase());
  }
  const policy = tags.get('p') || null;
  if (!policy || !['none', 'quarantine', 'reject'].includes(policy)) {
    return {
      status: 'problem',
      policy,
      findings: [
        {
          severity: 'warning',
          category: 'dns',
          title: `DMARC on ${domain} has no valid policy`,
          description: `The DMARC record on ${domain} needs "p=none", "p=quarantine" or "p=reject". Without it, receivers ignore the record.`,
        },
      ],
    };
  }
  return { status: 'ok', policy, findings: [] };
}

// ---------------------------------------------------------------- DKIM

export function dkimSelectorsFor(accounts: DomainAccountHint[]): string[] {
  const out: string[] = [];
  const add = (s?: string | null) => {
    const v = String(s || '').trim().toLowerCase();
    if (v && /^[a-z0-9][a-z0-9._-]{0,62}$/.test(v) && !out.includes(v)) out.push(v);
  };
  for (const a of accounts) add(a.dkim_selector);
  const esps = new Set(accounts.map(espOf));
  if (esps.has('google')) add('google');
  if (esps.has('microsoft')) {
    add('selector1');
    add('selector2');
  }
  for (const s of COMMON_DKIM_SELECTORS) add(s);
  return out;
}

export function isDkimKeyRecord(txt: string): boolean {
  // A real key has a non-empty p= tag; "p=" alone means the key was revoked.
  return /(^|;)\s*p=[A-Za-z0-9+/=]{16,}/.test(txt.replace(/\s+/g, ''));
}

export async function findDkimSelector(
  domain: string,
  selectors: string[],
  resolvers: DnsResolvers
): Promise<{ selector: string | null; anyAnswered: boolean }> {
  let anyAnswered = false;
  // Probe in small batches so a domain with no DKIM doesn't take 14 sequential timeouts.
  for (let i = 0; i < selectors.length; i += 5) {
    const batch = selectors.slice(i, i + 5);
    const results = await Promise.all(
      batch.map(async (sel) => ({ sel, res: await lookupTxt(resolvers, `${sel}._domainkey.${domain}`, 2000) }))
    );
    for (const { sel, res } of results) {
      if (!res.ok) continue;
      anyAnswered = true;
      if (res.records.some(isDkimKeyRecord)) return { selector: sel, anyAnswered };
    }
  }
  return { selector: null, anyAnswered };
}

// ---------------------------------------------------------------- Blocklists

export interface DomainBlocklist {
  zone: string;
  label: string;
  /** Return code that means "listed". */
  isListed: (ip: string) => boolean;
  /** Return code that means "the list refused to answer this resolver". */
  isRefused: (ip: string) => boolean;
}

const lastOctet = (ip: string) => Number(ip.split('.')[3]);

export const DOMAIN_BLOCKLISTS: DomainBlocklist[] = [
  {
    zone: 'dbl.spamhaus.org',
    label: 'Spamhaus DBL',
    // 127.0.1.2-99: listed. 127.255.255.x: query refused (public resolver or rate limit).
    isListed: (ip) => /^127\.0\.1\.\d+$/.test(ip) && lastOctet(ip) >= 2 && lastOctet(ip) <= 199,
    isRefused: (ip) => ip.startsWith('127.255.255.'),
  },
  {
    zone: 'multi.surbl.org',
    label: 'SURBL',
    // 127.0.0.1 means the query was refused; other 127.0.0.x values are list bitmasks.
    isListed: (ip) => /^127\.0\.0\.\d+$/.test(ip) && lastOctet(ip) > 1,
    isRefused: (ip) => ip === '127.0.0.1',
  },
  {
    zone: 'multi.uribl.com',
    label: 'URIBL',
    isListed: (ip) => /^127\.0\.0\.\d+$/.test(ip) && lastOctet(ip) > 1 && lastOctet(ip) < 16,
    isRefused: (ip) => ip === '127.0.0.1' || ip === '127.0.0.255',
  },
];

export async function checkDomainBlocklists(
  domain: string,
  resolvers: DnsResolvers,
  lists: DomainBlocklist[] = DOMAIN_BLOCKLISTS
): Promise<{ listedOn: string[]; unchecked: string[] }> {
  const listedOn: string[] = [];
  const unchecked: string[] = [];
  await Promise.all(
    lists.map(async (bl) => {
      try {
        const ips = await withTimeout(resolvers.resolve4(`${domain}.${bl.zone}`), 2500);
        if (ips.some(bl.isListed)) listedOn.push(bl.label);
        else if (ips.length > 0 && ips.every(bl.isRefused)) unchecked.push(bl.label);
      } catch (err) {
        if (!isDnsNotFound(err)) unchecked.push(bl.label);
      }
    })
  );
  const order = (l: string) => lists.findIndex((b) => b.label === l);
  return {
    listedOn: listedOn.sort((a, b) => order(a) - order(b)),
    unchecked: unchecked.sort((a, b) => order(a) - order(b)),
  };
}

export function blocklistFinding(domain: string, listedOn: string[], kind: 'sending' | 'tracking'): DomainCheckFinding {
  return {
    severity: 'critical',
    category: 'blacklist',
    title: kind === 'tracking' ? `Tracking domain ${domain} is on a blocklist` : `${domain} is on a blocklist`,
    description:
      kind === 'tracking'
        ? `Your tracking domain ${domain} is listed on ${listedOn.join(', ')}. Links through it can send emails to spam. Switch tracking off or to another domain, and request removal from the list.`
        : `${domain} is listed on ${listedOn.join(', ')}. Pause sending from this domain, find the cause (often a bad list or spam complaints) and request removal from the list.`,
  };
}

// ---------------------------------------------------------------- Whole domain

export async function checkSendingDomain(
  domain: string,
  accounts: DomainAccountHint[],
  resolvers: DnsResolvers
): Promise<DomainCheckResult> {
  const result: DomainCheckResult = {
    domain,
    spf: 'unknown',
    dkim: 'unknown',
    dkimSelector: null,
    dmarc: 'unknown',
    dmarcPolicy: null,
    blocklistedOn: [],
    blocklistsUnchecked: [],
    signalsChecked: 0,
    findings: [],
  };

  const [apex, dmarcTxt, dkim, bl] = await Promise.all([
    lookupTxt(resolvers, domain),
    lookupTxt(resolvers, `_dmarc.${domain}`),
    findDkimSelector(domain, dkimSelectorsFor(accounts), resolvers),
    checkDomainBlocklists(domain, resolvers),
  ]);

  if (dkim.selector) {
    result.dkim = 'ok';
    result.dkimSelector = dkim.selector;
  } else if (dkim.anyAnswered) {
    result.dkim = 'missing';
  }
  result.signalsChecked += 1;

  if (apex.ok) {
    const spf = analyzeSpf(domain, apex.records, accounts, result.dkim !== 'missing');
    result.spf = spf.status;
    result.findings.push(...spf.findings);
    result.signalsChecked += 1;
  }

  if (result.dkim === 'missing' && result.spf !== 'missing') {
    const tried = dkimSelectorsFor(accounts).slice(0, 4).join(', ');
    result.findings.push({
      severity: 'warning',
      category: 'dns',
      title: `No DKIM key found for ${domain}`,
      description: `We found no DKIM key for ${domain} (tried ${tried} and others). Turn on DKIM signing with your mail provider. If it uses a custom selector, add it to the inbox's settings.`,
    });
  }

  if (dmarcTxt.ok) {
    const dmarc = analyzeDmarc(domain, dmarcTxt.records);
    result.dmarc = dmarc.status;
    result.dmarcPolicy = dmarc.policy;
    result.findings.push(...dmarc.findings);
    result.signalsChecked += 1;
  }

  result.blocklistedOn = bl.listedOn;
  result.blocklistsUnchecked = bl.unchecked;
  result.signalsChecked += DOMAIN_BLOCKLISTS.length - bl.unchecked.length;
  if (bl.listedOn.length > 0) result.findings.push(blocklistFinding(domain, bl.listedOn, 'sending'));

  return result;
}

export function sendingDomainOf(email: string | null | undefined): string | null {
  const d = String(email || '').split('@')[1]?.toLowerCase().trim();
  if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return null;
  return d;
}
