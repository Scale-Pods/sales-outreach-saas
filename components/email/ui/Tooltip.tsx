'use client';

import React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { Info } from 'lucide-react';

export function ScalePodsTooltipProvider({
  children,
  delayDuration = 150,
}: {
  children: React.ReactNode;
  delayDuration?: number;
}) {
  return (
    <TooltipPrimitive.Provider delayDuration={delayDuration} skipDelayDuration={100}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export interface ScalePodsTooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  disabled?: boolean;
  className?: string;
}

export function ScalePodsTooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  disabled = false,
  className = '',
}: ScalePodsTooltipProps) {
  if (disabled || !content) {
    return children;
  }

  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={sideOffset}
          className={`z-[90] max-w-[260px] rounded-md border border-white/10 bg-[#16161A] px-2.5 py-1.5 text-[11px] leading-relaxed text-zinc-200 shadow-xl animate-popover-enter select-none ${className}`}
        >
          {content}
          <TooltipPrimitive.Arrow className="fill-[#16161A]" width={10} height={5} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function InfoTooltip({
  content,
  label = 'More info',
  side = 'top',
}: {
  content: React.ReactNode;
  label?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
}) {
  return (
    <ScalePodsTooltip content={content} side={side}>
      <button
        type="button"
        aria-label={label}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-zinc-500 hover:text-zinc-200 focus-visible:text-white transition-colors shrink-0"
      >
        <Info className="w-3.5 h-3.5" />
      </button>
    </ScalePodsTooltip>
  );
}
