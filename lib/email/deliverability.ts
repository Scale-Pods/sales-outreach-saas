/**
 * Slice 6 & 7 Deliverability Engine:
 * - ESP Classifier (Google Workspace, Microsoft 365, Other) with 24h shared DNS cache
 * - Pre-Send MX Lead Verification (Valid, Invalid, Disposable, Unverified)
 * - Transient DNS Timeout Protection (preserves 'unverified' instead of false 'invalid')
 * - Multi-Selector DKIM Discovery (custom dkim_selector + fallback selectors)
 * - Pluggable EmailVerificationProvider Interface
 */

import dns from 'dns';
import { createAdminClient } from './supabase/admin';

export type EspType = 'google' | 'microsoft' | 'other';
export type VerificationStatus = 'unverified' | 'valid' | 'invalid' | 'disposable';

export interface DnsHealthResult {
  spf: boolean;
  dmarc: boolean;
  dkim: boolean;
  dkim_selector?: string | null;
  checked_at: string;
  issues: string[];
}

export interface DomainClassificationResult {
  domain: string;
  esp_type: EspType;
  has_mx: boolean;
  mx_records: string[];
  is_transient?: boolean;
}

export interface EmailVerificationResult {
  email: string;
  domain: string;
  verification_status: VerificationStatus;
  esp_type: EspType;
  reason?: string;
  provider?: string;
}

// Pluggable Verification Provider Interface
export interface EmailVerificationProvider {
  readonly name: string;
  verify(email: string): Promise<EmailVerificationResult>;
}

// Compact set of high-frequency temporary and throwaway email providers
export const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  'yopmail.com',
  '10minutemail.com',
  'trashmail.com',
  'sharklasers.com',
  'getairmail.com',
  'dispostable.com',
  'throwawaymail.com',
  'fakeinbox.com',
  'burnermail.io',
  'maildrop.cc',
]);

const TIMEOUT_MS = 3000;

/**
 * Timeout wrapper around async DNS calls to prevent hanging dispatch or UI workers.
 * Attaches code = 'ETIMEOUT' on expiration for transient classification.
 */
export async function withDnsTimeout<T>(promise: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err: any = new Error(`DNS resolution timed out after ${ms}ms`);
      err.code = 'ETIMEOUT';
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer!);
  }
}

/**
 * Classify a domain's email service provider via MX records with 24h shared caching.
 * Distinguishes transient failures (ETIMEOUT, EAI_AGAIN) from definitive missing MX (ENOTFOUND, ENODATA).
 */
export async function classifyDomainMx(domainInput: string): Promise<DomainClassificationResult> {
  const domain = (domainInput || '').toLowerCase().trim();
  if (!domain || !domain.includes('.')) {
    return { domain, esp_type: 'other', has_mx: false, mx_records: [], is_transient: false };
  }

  const admin = createAdminClient();

  // 1. Check shared domain_dns_cache (24-hour TTL)
  try {
    const { data: cached } = await admin
      .from('domain_dns_cache')
      .select('*')
      .eq('domain', domain)
      .maybeSingle();

    if (cached && cached.checked_at) {
      const ageMs = Date.now() - new Date(cached.checked_at).getTime();
      const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
      if (ageMs < TTL_MS) {
        return {
          domain,
          esp_type: cached.esp_type as EspType,
          has_mx: cached.has_mx,
          mx_records: cached.mx_records || [],
          is_transient: false,
        };
      }
    }
  } catch (err) {
    // Non-fatal cache read error; fall through to live DNS
    console.warn(`[deliverability] cache lookup error for ${domain}:`, err);
  }

  // 2. Perform live MX lookup with 3000ms timeout
  let mxRecords: dns.MxRecord[] = [];
  let isTransient = false;

  try {
    mxRecords = await withDnsTimeout(dns.promises.resolveMx(domain), TIMEOUT_MS);
  } catch (err: any) {
    const code = err?.code || '';
    const msg = (err?.message || '').toLowerCase();

    // Transient network/timeout errors vs definitive non-existence
    if (
      code === 'ETIMEOUT' ||
      code === 'EAI_AGAIN' ||
      code === 'ECONNREFUSED' ||
      code === 'EBUSY' ||
      msg.includes('timed out')
    ) {
      isTransient = true;
    }
    mxRecords = [];
  }

  // If transient error, do NOT persist to cache and signal transient state
  if (isTransient) {
    return {
      domain,
      esp_type: 'other',
      has_mx: false,
      mx_records: [],
      is_transient: true,
    };
  }

  const exchanges = (mxRecords || [])
    .sort((a, b) => a.priority - b.priority)
    .map((r) => (r.exchange || '').toLowerCase().trim())
    .filter(Boolean);

  const hasMx = exchanges.length > 0;
  let espType: EspType = 'other';

  if (hasMx) {
    const isGoogle = exchanges.some(
      (ex) =>
        ex.includes('google.com') ||
        ex.includes('googlemail.com') ||
        ex.includes('aspmx.l.google.com')
    );

    const isMicrosoft = exchanges.some(
      (ex) =>
        ex.includes('outlook.com') ||
        ex.includes('protection.outlook.com') ||
        ex.includes('mail.eo.outlook.com')
    );

    if (isGoogle) {
      espType = 'google';
    } else if (isMicrosoft) {
      espType = 'microsoft';
    } else {
      espType = 'other';
    }
  }

  // 3. Persist definitive results into shared domain_dns_cache
  try {
    await admin.from('domain_dns_cache').upsert({
      domain,
      esp_type: espType,
      has_mx: hasMx,
      mx_records: exchanges,
      checked_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn(`[deliverability] cache write error for ${domain}:`, err);
  }

  return {
    domain,
    esp_type: espType,
    has_mx: hasMx,
    mx_records: exchanges,
    is_transient: false,
  };
}

/**
 * Verify a single prospect email address:
 * Syntax check -> Disposable check -> Live MX classification.
 * Returns 'unverified' on transient timeouts so leads are not falsely marked invalid.
 */
export async function verifyEmailAddress(emailInput: string): Promise<EmailVerificationResult> {
  const email = (emailInput || '').trim();
  const parts = email.split('@');

  // RFC basic syntax check
  const emailRegex =
    /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  if (!email || parts.length !== 2 || !emailRegex.test(email)) {
    return {
      email,
      domain: parts[1] || '',
      verification_status: 'invalid',
      esp_type: 'other',
      reason: 'Invalid email address syntax',
      provider: 'inhouse_mx',
    };
  }

  const domain = parts[1].toLowerCase().trim();

  // Disposable domain check
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return {
      email,
      domain,
      verification_status: 'disposable',
      esp_type: 'other',
      reason: 'Disposable/temporary mailbox domain',
      provider: 'inhouse_mx',
    };
  }

  // MX resolution check
  const mxResult = await classifyDomainMx(domain);

  // Transient DNS error -> keep unverified (do NOT discard or fail lead)
  if (mxResult.is_transient) {
    return {
      email,
      domain,
      verification_status: 'unverified',
      esp_type: 'other',
      reason: 'DNS MX lookup timed out or returned transient network error',
      provider: 'inhouse_mx',
    };
  }

  // Definitive absence of MX records
  if (!mxResult.has_mx) {
    return {
      email,
      domain,
      verification_status: 'invalid',
      esp_type: 'other',
      reason: 'Domain has no active MX exchange records',
      provider: 'inhouse_mx',
    };
  }

  return {
    email,
    domain,
    verification_status: 'valid',
    esp_type: mxResult.esp_type,
    provider: 'inhouse_mx',
  };
}

/**
 * Default In-House MX & Disposable Verification Provider
 */
export class InHouseMxDisposableProvider implements EmailVerificationProvider {
  readonly name = 'inhouse_mx';

  async verify(email: string): Promise<EmailVerificationResult> {
    return verifyEmailAddress(email);
  }
}

// Active provider registry (allows plugging in Reoon/MailVeri in future without touching dispatch or UI)
let activeVerificationProvider: EmailVerificationProvider = new InHouseMxDisposableProvider();

export function getVerificationProvider(): EmailVerificationProvider {
  return activeVerificationProvider;
}

export function setVerificationProvider(provider: EmailVerificationProvider): void {
  activeVerificationProvider = provider;
}

/**
 * Live Domain Health Checker (SPF, DMARC, DKIM) for sending mailboxes.
 * Supports multi-selector DKIM discovery: checks custom selector first, then common selectors.
 */
export async function checkSenderDomainHealth(
  emailOrDomain: string,
  customDkimSelector?: string | null
): Promise<DnsHealthResult> {
  const input = (emailOrDomain || '').trim();
  const domain = (input.includes('@') ? input.split('@')[1] : input).toLowerCase().trim();

  const issues: string[] = [];
  let spf = false;
  let dmarc = false;
  let dkim = false;
  let matchedDkimSelector: string | null = null;

  if (!domain || !domain.includes('.')) {
    return {
      spf: false,
      dmarc: false,
      dkim: false,
      dkim_selector: null,
      checked_at: new Date().toISOString(),
      issues: ['Invalid domain name provided'],
    };
  }

  // 1. Resolve SPF on apex domain
  try {
    const apexTxt = await withDnsTimeout(dns.promises.resolveTxt(domain), TIMEOUT_MS);
    const flattened = apexTxt.map((chunks) => chunks.join('')).map((t) => t.trim());
    const spfRecord = flattened.find((txt) => txt.startsWith('v=spf1'));
    if (spfRecord) {
      spf = true;
    } else {
      issues.push('Missing SPF record on root domain');
    }
  } catch (err) {
    issues.push('Could not resolve SPF record on root domain');
  }

  // 2. Resolve DMARC on _dmarc.domain
  try {
    const dmarcHost = `_dmarc.${domain}`;
    const dmarcTxt = await withDnsTimeout(dns.promises.resolveTxt(dmarcHost), TIMEOUT_MS);
    const flattened = dmarcTxt.map((chunks) => chunks.join('')).map((t) => t.trim());
    const dmarcRecord = flattened.find((txt) => txt.startsWith('v=DMARC1'));
    if (dmarcRecord) {
      dmarc = true;
    } else {
      issues.push(`Missing DMARC policy on ${dmarcHost}`);
    }
  } catch (err) {
    issues.push(`Could not resolve DMARC policy on _dmarc.${domain}`);
  }

  // 3. Multi-Selector DKIM Discovery
  const selectorsToProbe: string[] = [];
  if (customDkimSelector && customDkimSelector.trim()) {
    selectorsToProbe.push(customDkimSelector.trim().toLowerCase());
  }

  const commonSelectors = [
    'google',
    '20230601',
    '20210112',
    'selector1',
    'selector2',
    'default',
    'k1',
    's1',
    's2',
    'dkim',
    'mail',
  ];

  for (const s of commonSelectors) {
    if (!selectorsToProbe.includes(s)) {
      selectorsToProbe.push(s);
    }
  }

  for (const selector of selectorsToProbe) {
    try {
      const dkimHost = `${selector}._domainkey.${domain}`;
      const dkimTxt = await withDnsTimeout(dns.promises.resolveTxt(dkimHost), 1500);
      const flattened = dkimTxt.map((chunks) => chunks.join('')).map((t) => t.trim());
      const dkimRecord = flattened.find(
        (txt) => txt.includes('v=DKIM1') || txt.includes('k=rsa') || txt.includes('p=')
      );
      if (dkimRecord) {
        dkim = true;
        matchedDkimSelector = selector;
        break;
      }
    } catch {
      // Continue checking next selector
    }
  }

  if (!dkim) {
    issues.push(
      `No active DKIM record detected on probed selectors (${selectorsToProbe.slice(0, 5).join(', ')})`
    );
  }

  return {
    spf,
    dmarc,
    dkim,
    dkim_selector: matchedDkimSelector,
    checked_at: new Date().toISOString(),
    issues,
  };
}
