'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { ScalePodsNeuralPulse } from '@/components/email/ui/animations';

const POS_STORAGE_KEY = 'scalepods_ai_launcher_pos_v4';
const LAUNCHER_SIZE = 52;
const VIEWPORT_MARGIN = 16;
const DRAG_THRESHOLD_PX = 5;
const MOBILE_BREAKPOINT_PX = 640;

// Mirrors the global Help pill (`fixed bottom-5 right-5 h-12 px-4`) + 12px clearance
const HELP_PILL_RIGHT_OFFSET = 20;
const HELP_PILL_BOTTOM_OFFSET = 20;
const HELP_PILL_WIDTH = 92;
const HELP_PILL_HEIGHT = 48;
const HELP_PILL_GAP = 12;

interface EdgeAnchor {
  anchorX: 'left' | 'right';
  offsetX: number;
  anchorY: 'top' | 'bottom';
  offsetY: number;
  isDefault?: boolean;
}

function getDefaultAnchor(viewportWidth?: number): EdgeAnchor {
  const isNarrow =
    typeof viewportWidth === 'number'
      ? viewportWidth < MOBILE_BREAKPOINT_PX
      : typeof window !== 'undefined' && window.innerWidth < MOBILE_BREAKPOINT_PX;

  if (isNarrow) {
    // Stack cleanly above the Help pill (`bottom-20 right-4`)
    return {
      anchorX: 'right',
      offsetX: VIEWPORT_MARGIN,
      anchorY: 'bottom',
      offsetY: HELP_PILL_BOTTOM_OFFSET + HELP_PILL_HEIGHT + HELP_PILL_GAP, // 80px
      isDefault: true,
    };
  }

  // Dock cleanly to the left of the Help pill (`bottom-5 right-[124px]`, >=12px gap)
  return {
    anchorX: 'right',
    offsetX: HELP_PILL_RIGHT_OFFSET + HELP_PILL_WIDTH + HELP_PILL_GAP, // 124px
    anchorY: 'bottom',
    offsetY: HELP_PILL_BOTTOM_OFFSET, // 20px
    isDefault: true,
  };
}

function avoidHelpPillCollision(
  x: number,
  y: number,
  vw: number,
  vh: number
): { x: number; y: number } {
  const helpLeft = vw - HELP_PILL_RIGHT_OFFSET - HELP_PILL_WIDTH - HELP_PILL_GAP;
  const helpTop = vh - HELP_PILL_BOTTOM_OFFSET - HELP_PILL_HEIGHT - HELP_PILL_GAP;
  const helpRight = vw - HELP_PILL_RIGHT_OFFSET + HELP_PILL_GAP;
  const helpBottom = vh - HELP_PILL_BOTTOM_OFFSET + HELP_PILL_GAP;

  const overlapsHoriz = x + LAUNCHER_SIZE > helpLeft && x < helpRight;
  const overlapsVert = y + LAUNCHER_SIZE > helpTop && y < helpBottom;

  if (!overlapsHoriz || !overlapsVert) {
    return { x, y };
  }

  if (vw < MOBILE_BREAKPOINT_PX) {
    return {
      x: Math.max(VIEWPORT_MARGIN, Math.min(vw - LAUNCHER_SIZE - VIEWPORT_MARGIN, x)),
      y: Math.max(VIEWPORT_MARGIN, helpTop - LAUNCHER_SIZE),
    };
  }

  const shiftedLeftX = Math.max(VIEWPORT_MARGIN, helpLeft - LAUNCHER_SIZE);
  const shiftedUpY = Math.max(VIEWPORT_MARGIN, helpTop - LAUNCHER_SIZE);
  const distLeft = Math.abs(x - shiftedLeftX);
  const distUp = Math.abs(y - shiftedUpY);

  return distLeft <= distUp ? { x: shiftedLeftX, y } : { x, y: shiftedUpY };
}

function clampPosition(x: number, y: number): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxX = Math.max(VIEWPORT_MARGIN, vw - LAUNCHER_SIZE - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, vh - LAUNCHER_SIZE - VIEWPORT_MARGIN);
  const clampedX = Math.round(Math.min(maxX, Math.max(VIEWPORT_MARGIN, x)));
  const clampedY = Math.round(Math.min(maxY, Math.max(VIEWPORT_MARGIN, y)));
  const resolved = avoidHelpPillCollision(clampedX, clampedY, vw, vh);
  return {
    x: Math.round(Math.min(maxX, Math.max(VIEWPORT_MARGIN, resolved.x))),
    y: Math.round(Math.min(maxY, Math.max(VIEWPORT_MARGIN, resolved.y))),
  };
}

function resolveAnchorToXY(anchor: EdgeAnchor): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  const effective = anchor.isDefault ? getDefaultAnchor(window.innerWidth) : anchor;
  const rawX =
    effective.anchorX === 'left'
      ? effective.offsetX
      : window.innerWidth - LAUNCHER_SIZE - effective.offsetX;
  const rawY =
    effective.anchorY === 'top'
      ? effective.offsetY
      : window.innerHeight - LAUNCHER_SIZE - effective.offsetY;
  return clampPosition(rawX, rawY);
}

function xyToEdgeAnchor(x: number, y: number): EdgeAnchor {
  if (typeof window === 'undefined') return getDefaultAnchor();
  const centerX = x + LAUNCHER_SIZE / 2;
  const centerY = y + LAUNCHER_SIZE / 2;
  const anchorX: 'left' | 'right' = centerX <= window.innerWidth / 2 ? 'left' : 'right';
  const anchorY: 'top' | 'bottom' = centerY <= window.innerHeight / 2 ? 'top' : 'bottom';
  const offsetX =
    anchorX === 'left'
      ? Math.max(VIEWPORT_MARGIN, Math.round(x))
      : Math.max(VIEWPORT_MARGIN, Math.round(window.innerWidth - LAUNCHER_SIZE - x));
  const offsetY =
    anchorY === 'top'
      ? Math.max(VIEWPORT_MARGIN, Math.round(y))
      : Math.max(VIEWPORT_MARGIN, Math.round(window.innerHeight - LAUNCHER_SIZE - y));
  return { anchorX, offsetX, anchorY, offsetY, isDefault: false };
}

export interface DraggableAiLauncherProps {
  isOpen: boolean;
  isStreaming?: boolean;
  onToggle: () => void;
}

export function DraggableAiLauncher({
  isOpen,
  isStreaming = false,
  onToggle,
}: DraggableAiLauncherProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [tooltipSide, setTooltipSide] = useState<'left' | 'right'>('left');
  const [isDragging, setIsDragging] = useState(false);

  const anchorRef = useRef<EdgeAnchor>(getDefaultAnchor());
  const posRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    hasDragged: boolean;
  } | null>(null);

  useEffect(() => {
    let initialAnchor = getDefaultAnchor(window.innerWidth);
    try {
      const raw = localStorage.getItem(POS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          (parsed?.anchorX === 'left' || parsed?.anchorX === 'right') &&
          (parsed?.anchorY === 'top' || parsed?.anchorY === 'bottom') &&
          typeof parsed?.offsetX === 'number' &&
          typeof parsed?.offsetY === 'number'
        ) {
          initialAnchor = { ...parsed, isDefault: parsed.isDefault === true };
        }
      }
    } catch {
      initialAnchor = getDefaultAnchor(window.innerWidth);
    }

    anchorRef.current = initialAnchor;
    const synced = resolveAnchorToXY(initialAnchor);
    posRef.current = synced;
    setPos(synced);
    setTooltipSide(initialAnchor.anchorX === 'left' ? 'right' : 'left');

    const handleViewportSync = () => {
      const next = resolveAnchorToXY(anchorRef.current);
      posRef.current = next;
      setPos(next);
      setTooltipSide(anchorRef.current.anchorX === 'left' ? 'right' : 'left');
    };

    window.addEventListener('resize', handleViewportSync);
    window.visualViewport?.addEventListener('resize', handleViewportSync);
    return () => {
      window.removeEventListener('resize', handleViewportSync);
      window.visualViewport?.removeEventListener('resize', handleViewportSync);
    };
  }, []);

  if (!pos) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      hasDragged: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startClientX;
    const dy = e.clientY - st.startClientY;
    if (!st.hasDragged && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      st.hasDragged = true;
      setIsDragging(true);
    }
    if (st.hasDragged) {
      const next = clampPosition(st.originX + dx, st.originY + dy);
      posRef.current = next;
      setPos(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);

    if (st.hasDragged) {
      const clamped = clampPosition(posRef.current.x, posRef.current.y);
      posRef.current = clamped;
      setPos(clamped);
      const nextAnchor = xyToEdgeAnchor(clamped.x, clamped.y);
      anchorRef.current = nextAnchor;
      setTooltipSide(nextAnchor.anchorX === 'left' ? 'right' : 'left');
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(nextAnchor));
      } catch {}
    } else {
      onToggle();
    }
  };

  const handleDoubleClick = () => {
    const def = getDefaultAnchor(window.innerWidth);
    anchorRef.current = def;
    const synced = resolveAnchorToXY(def);
    posRef.current = synced;
    setPos(synced);
    setTooltipSide('left');
    try {
      localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(def));
    } catch {}
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onToggle();
    }
  };

  return (
    <ScalePodsTooltip
      content="ScalePods AI Copilot (Drag to move • Double-click resets bottom-right)"
      side={tooltipSide}
    >
      <button
        type="button"
        data-testid="draggable-ai-launcher"
        aria-label="Toggle ScalePods AI Copilot (Drag to move)"
        aria-pressed={isOpen}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
        style={{
          width: `${LAUNCHER_SIZE}px`,
          height: `${LAUNCHER_SIZE}px`,
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${isOpen ? 0.85 : isDragging ? 1.06 : 1})`,
          touchAction: 'none',
        }}
        className={`fixed top-0 left-0 z-40 rounded-2xl border flex items-center justify-center shadow-2xl select-none transition-opacity duration-150 ${
          isOpen
            ? 'opacity-0 pointer-events-none'
            : 'opacity-100 pointer-events-auto'
        } ${
          isStreaming
            ? 'bg-[#101013] border-blue-500/60 shadow-[0_0_24px_rgba(59,130,246,0.28)]'
            : 'bg-[#101013] border-white/[0.14] hover:border-blue-500/50 hover:bg-[#16161A]'
        } ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        {isStreaming ? (
          <ScalePodsNeuralPulse size={36} className="text-blue-400" />
        ) : (
          <span className="relative flex items-center justify-center w-9 h-9">
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full border border-blue-500/30 sp-status-breathe"
            />
            <img
              src="/brand/scalepods-icon.png"
              alt="ScalePods AI"
              draggable={false}
              className="w-6 h-6 object-contain pointer-events-none rounded-md"
            />
          </span>
        )}
      </button>
    </ScalePodsTooltip>
  );
}
