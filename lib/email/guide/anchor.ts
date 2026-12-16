/**
 * Where to put the setup-guide card so it sits next to the thing it explains
 * instead of on top of it. Pure function so it can be tested without a browser.
 * Returns null when the card should fall back to its corner dock.
 */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CoachAnchor {
  left: number;
  top: number;
  side: 'right' | 'left' | 'below' | 'above';
}

const GAP = 14;
const EDGE = 12;
/** Keep clear of the app's top bar. */
const TOP_SAFE = 64;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function computeCoachAnchor(
  target: Box,
  panel: { width: number; height: number },
  viewport: { width: number; height: number }
): CoachAnchor | null {
  const { width: vw, height: vh } = viewport;
  const { width: pw, height: ph } = panel;
  if (vw < 768) return null; // phones use the bottom sheet
  if (target.width <= 0 || target.height <= 0) return null;
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  // Target scrolled out of view: dock in the corner.
  if (bottom < TOP_SAFE || target.top > vh - EDGE) return null;
  // Target fills most of the screen (a whole page section): beside it is impossible, use the corner.
  if (target.width > vw * 0.7 && target.height > vh * 0.6) return null;

  const maxTop = vh - ph - EDGE;
  if (maxTop < TOP_SAFE) return null;
  const alignedTop = clamp(target.top, TOP_SAFE, maxTop);

  if (right + GAP + pw <= vw - EDGE) return { left: right + GAP, top: alignedTop, side: 'right' };
  if (target.left - GAP - pw >= EDGE) return { left: target.left - GAP - pw, top: alignedTop, side: 'left' };

  const alignedLeft = clamp(target.left, EDGE, vw - pw - EDGE);
  if (bottom + GAP + ph <= vh - EDGE) return { left: alignedLeft, top: bottom + GAP, side: 'below' };
  if (target.top - GAP - ph >= TOP_SAFE) return { left: alignedLeft, top: target.top - GAP - ph, side: 'above' };
  return null;
}
