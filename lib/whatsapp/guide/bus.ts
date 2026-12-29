/**
 * How the setup guide tells a page to show a part of itself (a settings tab, a side of the campaign
 * editor). The request is also kept, so a page that mounts after the guide asked still gets it.
 */
import { useEffect, useRef } from 'react';
import type { WaGuidePlace } from './steps';

const EVENT = 'sp:wa-guide-show';
const KEEP_MS = 5000;

export type WaGuideShow = { tab?: string; editor?: WaGuidePlace['editor']; editorView?: WaGuidePlace['editorView']; openEditor?: boolean };

let pending: { show: WaGuideShow; at: number } | null = null;

export function emitWaGuideShow(show: WaGuideShow) {
  pending = { show, at: Date.now() };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EVENT, { detail: show }));
}

/** Runs `onShow` for each request, including one made just before this component appeared. */
export function useWaGuideShow(onShow: (show: WaGuideShow) => void) {
  const latest = useRef(onShow);
  latest.current = onShow;
  useEffect(() => {
    if (pending && Date.now() - pending.at < KEEP_MS) latest.current(pending.show);
    const handler = (e: Event) => latest.current((e as CustomEvent<WaGuideShow>).detail);
    window.addEventListener(EVENT, handler);
    return () => window.removeEventListener(EVENT, handler);
  }, []);
}
