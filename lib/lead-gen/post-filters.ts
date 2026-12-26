import type { CanonicalIcpFilters, NormalizedLead } from '@/lib/lead-gen/types';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Filters no provider applies in its search request, applied to returned leads instead.
 * - excludeKeywords: drop a lead whose title, headline, company, industry or keywords
 *   contain one of the words (whole word, any case).
 * - excludeTitles: drop a lead whose title contains one of them (Hunter and Forager can't exclude).
 * - hasPhone: drop a lead only when the provider says it has no phone. Leads whose
 *   phone availability is unknown (common in preview) are kept, so the filter never
 *   empties a result just because a provider didn't report it.
 * Returns the reason a lead is dropped, or null to keep it.
 */
export function postFilterRejection(
  lead: NormalizedLead,
  filters: Pick<CanonicalIcpFilters, 'excludeKeywords' | 'hasPhone' | 'excludeTitles'>
): 'excluded_keyword' | 'excluded_title' | 'no_phone' | null {
  const titles = (filters.excludeTitles || []).map((w) => w.trim()).filter(Boolean);
  const title = typeof lead.title === 'string' ? lead.title : '';
  if (title && titles.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}($|[^\\p{L}\\p{N}])`, 'iu').test(title))) {
    return 'excluded_title';
  }
  const words = (filters.excludeKeywords || []).map((w) => w.trim()).filter(Boolean);
  if (words.length > 0) {
    const haystack = [
      lead.title,
      lead.headline,
      lead.company,
      lead.industry,
      ...(Array.isArray(lead.keywords) ? lead.keywords : []),
    ]
      .filter((x): x is string => typeof x === 'string' && x.length > 0)
      .join(' \n ');
    if (haystack && words.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}($|[^\\p{L}\\p{N}])`, 'iu').test(haystack))) {
      return 'excluded_keyword';
    }
  }
  if (filters.hasPhone === true) {
    const hasAny =
      Boolean(lead.phone) ||
      (Array.isArray(lead.phone_numbers) && lead.phone_numbers.length > 0) ||
      (Array.isArray(lead.all_phones) && lead.all_phones.length > 0);
    if (!hasAny && lead.has_phone_available === false) return 'no_phone';
  }
  return null;
}
