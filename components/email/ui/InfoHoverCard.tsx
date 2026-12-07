'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

export interface InfoHoverCardProps {
  title: string;
  description: string;
  example?: string | Array<{ label: string; value: string }>;
  side?: 'top' | 'bottom';
  align?: 'start' | 'center' | 'end';
  ariaLabel?: string;
  className?: string;
}

/**
 * Progressive-disclosure hover/focus card (`150ms ease-out`, max-w-xs, `#16161A`, `border-white/[0.12]`).
 * Renders via Portal to `document.body` so cards/tables with `overflow-hidden` never clip the popover.
 */
export function InfoHoverCard({
  title,
  description,
  example,
  side = 'top',
  align = 'center',
  ariaLabel,
  className = '',
}: InfoHoverCardProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placement: 'top' | 'bottom' }>({
    top: 0,
    left: 0,
    placement: side,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const estimatedHeight = 160;
    const estimatedWidth = 288;
    const placement: 'top' | 'bottom' =
      side === 'top' && rect.top < estimatedHeight + 16
        ? 'bottom'
        : side === 'bottom' && window.innerHeight - rect.bottom < estimatedHeight + 16
        ? 'top'
        : side;

    let left = rect.left + rect.width / 2 - estimatedWidth / 2;
    if (align === 'start') left = rect.left;
    if (align === 'end') left = rect.right - estimatedWidth;
    left = Math.max(12, Math.min(window.innerWidth - estimatedWidth - 12, left));

    const top = placement === 'top' ? rect.top - 8 : rect.bottom + 8;
    setCoords({ top, left, placement });
  };

  const handleOpen = () => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
    updatePosition();
    setOpen(true);
  };

  const handleClose = () => {
    if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
    closeTimeoutRef.current = setTimeout(() => setOpen(false), 90);
  };

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
    };
  }, []);

  return (
    <span className={`inline-flex items-center align-middle ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel || title}
        onMouseEnter={handleOpen}
        onMouseLeave={handleClose}
        onFocus={handleOpen}
        onBlur={handleClose}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) setOpen(false);
          else handleOpen();
        }}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-zinc-500 hover:text-zinc-200 focus-visible:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 transition-colors shrink-0"
      >
        <HelpCircle className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          role="tooltip"
          onMouseEnter={handleOpen}
          onMouseLeave={handleClose}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            width: 288,
            transform:
              coords.placement === 'top'
                ? 'translateY(-100%)'
                : 'translateY(0)',
          }}
          className="z-[140] max-w-xs rounded-xl bg-[#16161A] border border-white/[0.12] p-3.5 shadow-2xl text-left transition-all duration-150 ease-out opacity-100 animate-popover-enter"
        >
          <div className="text-xs font-semibold text-white mb-1">{title}</div>
          <p className="text-[11px] leading-relaxed text-zinc-300">{description}</p>
          {example && (
            <div className="mt-2.5 pt-2 border-t border-white/[0.08]">
              {typeof example === 'string' ? (
                <code className="block text-[10px] font-mono text-zinc-200 bg-[#09090B] border border-white/[0.08] rounded-md px-2 py-1.5 break-all">
                  {example}
                </code>
              ) : (
                <div className="space-y-1 text-[10px]">
                  {example.map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-2">
                      <span className="text-zinc-500">{item.label}</span>
                      <span className="font-mono text-zinc-200 truncate">{item.value}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>,
        document.body
      )}
    </span>
  );
}
