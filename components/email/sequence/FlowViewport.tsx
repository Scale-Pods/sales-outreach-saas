'use client';

/**
 * The sequence flow as a canvas: zoom it, fit it, drag the empty space to move around, and the picked
 * email is brought into view. Below the desktop layout it is a plain block that the page scrolls.
 */
import React, { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Scan, ZoomIn, ZoomOut } from 'lucide-react';

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.4;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));

export function FlowViewport({ selected, children }: { selected: string; children: ReactNode }) {
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const view = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // Ctrl or Command with the wheel (and a trackpad pinch) zooms the flow, not the whole page.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => clampZoom(z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // The picked node, or an email just added, is brought into view.
  const opened = useRef(false);
  useEffect(() => {
    // not on opening: the flow starts from the top, with who gets it and when
    if (!opened.current) {
      opened.current = true;
      return;
    }
    const v = view.current;
    const node = v?.querySelector<HTMLElement>('[aria-current="step"], [aria-pressed="true"]');
    if (!v || !node || v.scrollHeight <= v.clientHeight) return;
    const a = v.getBoundingClientRect();
    const b = node.getBoundingClientRect();
    if (b.top < a.top + 8) v.scrollBy({ top: b.top - a.top - 16, behavior: 'smooth' });
    else if (b.bottom > a.bottom - 56) v.scrollBy({ top: Math.min(b.bottom - a.bottom + 64, b.top - a.top - 16), behavior: 'smooth' });
  }, [selected]);

  // Dragging the empty canvas moves around it; nodes and controls keep their own drag and click.
  const startPan = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (e.button !== 0 || e.pointerType !== 'mouse' || (e.target as Element).closest('button, input, select, textarea, a, [role="button"]')) return;
    pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(e.pointerId);
    setPanning(true);
  };
  const movePan = (e: PointerEvent<HTMLDivElement>) => {
    const from = pan.current;
    if (!from) return;
    e.currentTarget.scrollLeft = from.left - (e.clientX - from.x);
    e.currentTarget.scrollTop = from.top - (e.clientY - from.y);
  };
  const endPan = () => {
    pan.current = null;
    setPanning(false);
  };

  /** the whole flow in view, never bigger than life */
  const fit = () => {
    const v = view.current;
    const c = content.current;
    if (!v || !c) return;
    const natural = c.getBoundingClientRect().height / zoom;
    setZoom(clampZoom(Math.min(1, (v.clientHeight - 64) / natural)));
    v.scrollTo({ top: 0, left: 0 });
  };

  return (
    <div className="relative min-w-0 lg:min-h-0 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-line">
      <div
        ref={view}
        onPointerDown={startPan}
        onPointerMove={movePan}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        className={`email-flow-view lg:h-full lg:overflow-auto lg:overscroll-contain lg:pb-14 ${panning ? 'lg:cursor-grabbing lg:select-none' : 'lg:cursor-grab'}`}
      >
        <div ref={content} style={{ zoom }}>
          {children}
        </div>
      </div>
      <div
        role="toolbar"
        aria-label="Flow tools"
        className="absolute bottom-2 left-1/2 z-10 hidden -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-lg lg:flex"
      >
        <Tool icon={ZoomOut} label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => setZoom((z) => clampZoom(z - 0.1))} />
        <button
          type="button"
          onClick={() => setZoom(1)}
          aria-label="Reset zoom"
          title="Reset zoom"
          className="h-7 w-12 rounded-lg text-[11px] tabular-nums text-fg-2 hover:bg-tint/[0.07] hover:text-fg"
        >
          {Math.round(zoom * 100)}%
        </button>
        <Tool icon={ZoomIn} label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => setZoom((z) => clampZoom(z + 0.1))} />
        <Tool icon={Scan} label="Fit the whole flow" onClick={fit} />
      </div>
    </div>
  );
}

function Tool({ icon: Icon, label, disabled, onClick }: { icon: typeof Scan; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-2 transition-colors hover:bg-tint/[0.07] hover:text-fg disabled:pointer-events-none disabled:opacity-30"
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}
