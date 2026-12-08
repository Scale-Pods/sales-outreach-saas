/**
 * Tracking Integrity & Security-Scanner / Prefetch Bot Detector (Slice 25B)
 *
 * Identifies known email security scanners, link prefetchers, link expanders, headless browsers,
 * CLI HTTP clients, and near-instantaneous (< 5 seconds after dispatch) hits so automated
 * scanning never inflates human engagement metrics or triggers false open/click filters.
 */

const BOT_UA_RULES: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /proofpoint/i, reason: 'ua_proofpoint' },
  { pattern: /mimecast/i, reason: 'ua_mimecast' },
  { pattern: /barracuda/i, reason: 'ua_barracuda' },
  { pattern: /safelinks|atp\.protection\.outlook|defender/i, reason: 'ua_defender_safelinks' },
  { pattern: /slackbot/i, reason: 'ua_slackbot' },
  { pattern: /whatsapp/i, reason: 'ua_whatsapp' },
  { pattern: /discordbot/i, reason: 'ua_discordbot' },
  { pattern: /telegrambot|facebookexternalhit|twitterbot|linkedinbot/i, reason: 'ua_link_preview_bot' },
  { pattern: /headlesschrome|phantomjs|playwright|puppeteer|selenium/i, reason: 'ua_headless_browser' },
  { pattern: /\bcurl\/|python-requests|python-urllib|wget\/|go-http-client|postmanruntime|axios\/|node-fetch|undici/i, reason: 'ua_scripted_http' },
  { pattern: /urlscan|virustotal|fireeye|symantec|trendmicro|fortiguard|zscaler|ironport|messagelabs|securityscanner/i, reason: 'ua_security_scanner' },
  { pattern: /^Mozilla\/5\.0$/i, reason: 'apple_mpp_proxy' },
  { pattern: /AppleMail|Mail\/[\d.]+.*CFNetwork/i, reason: 'apple_mpp_proxy' },
];

export const PREFETCH_THRESHOLD_MS = 5000;

export function detectTrackingBotHit(params: {
  userAgent?: string | null;
  sentAt?: string | Date | null;
  hitAt?: Date;
}): { isBot: boolean; botReason: string | null } {
  const ua = String(params.userAgent || '').trim();
  for (const rule of BOT_UA_RULES) {
    if (rule.pattern.test(ua)) {
      return { isBot: true, botReason: rule.reason };
    }
  }

  if (params.sentAt) {
    const sentTs = new Date(params.sentAt).getTime();
    const hitTs = (params.hitAt || new Date()).getTime();
    if (Number.isFinite(sentTs) && hitTs - sentTs < PREFETCH_THRESHOLD_MS) {
      return { isBot: true, botReason: 'prefetch_under_5s' };
    }
  }

  return { isBot: false, botReason: null };
}
