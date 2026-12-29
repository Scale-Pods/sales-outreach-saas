/** Turns an address as written in an HTML attribute ("a=1&amp;b=2") back into the plain address. */
export function decodeHtmlUrl(url: string): string {
  return String(url || '').replace(/&amp;|&#0*38;|&#x0*26;/gi, '&');
}
