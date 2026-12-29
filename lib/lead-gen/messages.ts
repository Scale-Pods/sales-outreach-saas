/**
 * Provider problems in words a customer can act on. The raw text (key names, HTTP codes) stays
 * in the server's own records.
 */
const NAMES: Record<string, string> = {
  apollo: 'Apollo',
  hunter: 'Hunter',
  pdl: 'People Data Labs',
  prospeo: 'Prospeo',
  forager: 'Forager',
};

export function providerName(id: string): string {
  return NAMES[String(id || '').toLowerCase()] || id;
}

export function friendlyProviderError(provider: string, raw: string | null | undefined): string {
  const name = providerName(provider);
  const text = String(raw || '');
  if (!text) return '';
  if (/missing [A-Z_]*(API_KEY|ACCOUNT_ID)/i.test(text)) return `${name} isn't set up yet, so it was skipped.`;
  if (/did not recognise/i.test(text)) return text.endsWith('.') ? text : `${text}.`;
  if (/needs at least one/i.test(text)) return `${name} needs at least one filter, such as a job title or location.`;
  if (/rate limit|429|circuit breaker/i.test(text)) return `${name} is busy. Try again in a minute.`;
  if (/credits used up|quota|402|INSUFFICIENT_CREDITS/i.test(text)) return `${name} has no search allowance left on our side. We need to top it up.`;
  if (/rejected the key|invalid.*key|key is invalid|401|403|auth|PLAN_REQUIRED/i.test(text)) {
    return `${name} didn't accept our connection, so it was skipped.`;
  }
  if (/no .*(contact|email)|not found|NO_MATCH/i.test(text)) return `${name} had no contact for this person.`;
  if (/still looking/i.test(text)) return text;
  if (/skipped in 0-credit preview/i.test(text)) return `${name} has no free preview, so Preview skips it.`;
  if (/does not support|doesn't support|requires|needs/i.test(text)) return `${name} can't do this for that lead.`;
  if (/not valid|invalid|not allowed/i.test(text)) return `${name} couldn't read one of the filters. Try simpler wording.`;
  if (/timeout|aborted|fetch failed|ECONN|ENOTFOUND/i.test(text)) return `${name} didn't answer in time.`;
  return `${name} had a problem and was skipped.`;
}
