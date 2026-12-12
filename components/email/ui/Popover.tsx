'use client';

import React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export function PopoverContent({
  children,
  className = '',
  align = 'start',
  sideOffset = 6,
  style,
  ...props
}: React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={12}
        style={{ backgroundColor: 'rgb(var(--surface))', ...style }}
        className={`z-[95] rounded-xl bg-surface opacity-100 border border-tint/[0.1] shadow-2xl focus:outline-none [&[data-state=open]]:animate-popover-enter ${className}`}
        {...props}
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}
