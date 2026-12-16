/**
 * The part of a page that actually scrolls. Public pages scroll the window; the app and portal
 * frames keep the window still and scroll a <main> inside it.
 */
export function pageScroller(doc: Document) {
    const root = doc.scrollingElement || doc.documentElement;
    const view = doc.defaultView!.innerHeight;
    if (root.scrollHeight > view + 4) return { top: root.scrollTop, height: root.scrollHeight, view };
    const inner = [...doc.querySelectorAll<HTMLElement>("main, [data-scroll-root]")].find((m) => m.scrollHeight > m.clientHeight + 4);
    if (inner) return { top: inner.scrollTop, height: inner.scrollHeight + (view - inner.clientHeight), view };
    return { top: 0, height: Math.max(root.scrollHeight, view), view };
}
