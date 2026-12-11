'use client';

/**
 * Reads a query parameter from window.location.search safely in client components.
 */
export function getUrlParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search).get(key);
  } catch {
    return null;
  }
}

export interface SetUrlParamsOptions {
  history?: 'push' | 'replace';
}

/**
 * Updates URL query parameters via window.history without full-route reloads.
 */
export function setUrlParams(
  updates: Record<string, string | null | undefined>,
  options: SetUrlParamsOptions = {}
): void {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === undefined || v === '') {
        params.delete(k);
      } else {
        params.set(k, v);
      }
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash || ''}`) {
      if (options.history === 'push') {
        window.history.pushState(window.history.state, '', nextUrl);
      } else {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
      window.dispatchEvent(
        new CustomEvent('sp:email-tab-change', {
          detail: {
            tab: params.get('tab'),
            campaignId: params.get('campaignId'),
          },
        })
      );
    }
  } catch {
    // Ignore history API errors in restricted environments
  }
}
