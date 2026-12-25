/**
 * Builds the exact email a test send puts on the wire, without sending it. The preview and the send
 * both call this with the same input, so what the preview shows is what arrives.
 */
import { renderSafeEmailTemplate } from './body-composer';
import { resolveTouchTrackingFlags } from './esp-matcher';
import {
  applyUnsubscribeBodyAndFooter,
  flattenHtmlForPlainText,
  formatListUnsubscribeHeader,
} from './unsubscribe';

export type TestEmailFormat = 'campaign' | 'html' | 'text';

export interface TestEmailOptions {
  stepOrder: number;
  stepTextOnly?: boolean | null;
  format?: TestEmailFormat;
  subject: string;
  body: string;
  /** Step 1's subject: a follow-up with no subject of its own is sent as "Re: <this>". */
  firstSubject?: string;
  seed: number;
  /** The three below fall back to the campaign's own settings. */
  unsubscribeHeader?: boolean;
  unsubscribeFooter?: boolean;
  includeAddress?: boolean;
  markAsTest?: boolean;
}

/** Small seeded generator (mulberry32), so one seed always picks the same spintax. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TestSampleLead {
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  job_title: string;
  website: string;
  phone: string;
  custom_variables: Record<string, string>;
}

const LEAD_FIELDS = ['first_name', 'last_name', 'company', 'job_title', 'website', 'phone'] as const;
const MAX_VALUE = 500;
const MAX_CUSTOM = 40;

/** The lead the test is filled in with: what the person typed, trimmed to sensible sizes. */
export function testSampleLead(raw: unknown, toEmail: string): TestSampleLead {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, MAX_VALUE) : '');
  const lead = { email: toEmail, custom_variables: {} } as TestSampleLead;
  for (const key of LEAD_FIELDS) lead[key] = text(src?.[key]);
  const custom = src?.custom_variables;
  if (custom && typeof custom === 'object' && !Array.isArray(custom)) {
    for (const [key, value] of Object.entries(custom).slice(0, MAX_CUSTOM)) {
      // these names are filled by the send itself, not by lead data
      if (key === '__proto__' || /^unsubscribe/i.test(key)) continue;
      lead.custom_variables[key.slice(0, 80)] = text(value);
    }
  }
  return lead;
}

export function buildTestEmail(args: {
  options: TestEmailOptions;
  campaign: Record<string, any>;
  account: Record<string, any>;
  physicalAddress: string;
  lead: TestSampleLead;
  unsubscribeUrl: string;
}) {
  const { options: o, campaign, account, physicalAddress, lead, unsubscribeUrl } = args;
  const random = seededRandom(o.seed);
  const sender = { ...account, physical_address: physicalAddress };

  let { subject, body } = renderSafeEmailTemplate({
    subjectTemplate: o.subject,
    bodyTemplate: o.body,
    lead,
    sender,
    unsubscribeUrl,
    random,
  });

  if (!subject.trim()) {
    const first =
      o.stepOrder > 1 && o.firstSubject
        ? renderSafeEmailTemplate({ subjectTemplate: o.firstSubject, bodyTemplate: '', lead, sender, unsubscribeUrl, random }).subject.trim()
        : '';
    const fallback = first || String(campaign.name || 'Test email');
    subject = o.stepOrder > 1 && !/^re:/i.test(fallback) ? `Re: ${fallback}` : fallback;
  }
  if (o.markAsTest) subject = `[Test] ${subject}`;

  const flags = resolveTouchTrackingFlags({
    stepOrder: o.stepOrder,
    stepTextOnly: o.stepTextOnly,
    campaignTextOnlyFirstTouch: campaign.text_only_first_touch,
    // a test never counts opens or clicks
    campaignTrackOpens: false,
    campaignTrackClicks: false,
  });
  const isPlaintext = o.format === 'text' ? true : o.format === 'html' ? false : flags.isPlaintext;

  if (!isPlaintext) {
    if (!/<(p|div|table|ul|ol|blockquote|h[1-6])\b/i.test(body)) {
      body = body.replace(/(<br\s*\/?>)?\r?\n/gi, (_m, existingBr) => (existingBr ? `${existingBr}\n` : '<br />\n'));
    }
  } else {
    body = flattenHtmlForPlainText(body)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(p|div)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  }

  const header = o.unsubscribeHeader ?? campaign.insert_unsubscribe_header !== false;
  const footer =
    o.unsubscribeFooter ??
    (campaign.insert_unsubscribe_header !== false && campaign.append_unsubscribe_footer !== false);
  const includeAddress = o.includeAddress ?? Boolean(campaign.include_physical_address);

  let listUnsubscribe: string | null = null;
  let listUnsubscribePost: string | null = null;
  if (header) {
    const headers = formatListUnsubscribeHeader(unsubscribeUrl, account.reply_to_email || account.email);
    listUnsubscribe = headers.listUnsubscribe;
    listUnsubscribePost = headers.listUnsubscribePost;
  }

  body = applyUnsubscribeBodyAndFooter({
    body,
    isHtml: !isPlaintext,
    unsubscribeUrl,
    shouldAppendFallbackFooter: footer,
    physicalAddress,
    includePhysicalAddress: includeAddress,
  });

  return { subject, body, isHtml: !isPlaintext, listUnsubscribe, listUnsubscribePost };
}
