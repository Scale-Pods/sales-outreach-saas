'use client';

import React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  align?: 'left' | 'right';
}

const EMPTY_SENTINEL = '__SCALEPODS_EMPTY_OPTION__';

/**
 * Portaled accessible Select dropdown backed by Radix UI Select primitives.
 * Prevents clipping inside overflow-hidden drawers, popovers, and scroll tables.
 */
export function Select({
  value,
  onValueChange,
  options,
  placeholder = 'Select...',
  disabled = false,
  className = '',
  triggerClassName = '',
  menuClassName = '',
  align = 'left',
}: SelectProps) {
  const safeValue = value === '' ? EMPTY_SENTINEL : value;
  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <div className={`relative inline-block ${className || 'w-full'}`}>
      <SelectPrimitive.Root
        value={safeValue}
        onValueChange={(nextVal) => onValueChange(nextVal === EMPTY_SENTINEL ? '' : nextVal)}
        disabled={disabled}
      >
        <SelectPrimitive.Trigger
          // triggerClassName adjusts the box; it never replaces it (a caller passing only "py-2" used to
          // lose the border, background and layout)
          className={twMerge(
            'w-full min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-xs text-fg whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
            disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
            triggerClassName,
          )}
        >
          <span className="min-w-0 flex-1 text-left truncate">
            <SelectPrimitive.Value placeholder={placeholder}>
              {selectedOption ? selectedOption.label : placeholder}
            </SelectPrimitive.Value>
          </span>
          <SelectPrimitive.Icon asChild>
            <ChevronDown className="w-3.5 h-3.5 text-fg-3 shrink-0" />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>

        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            position="popper"
            sideOffset={5}
            align={align === 'right' ? 'end' : 'start'}
            collisionPadding={10}
            className={`z-[120] min-w-[var(--radix-select-trigger-width)] max-w-xs max-h-60 overflow-y-auto rounded-lg bg-surface border border-tint/[0.08] py-1 shadow-2xl animate-popover-enter ${menuClassName}`}
          >
            <SelectPrimitive.Viewport className="p-0.5">
              {options.map((opt) => {
                const itemVal = opt.value === '' ? EMPTY_SENTINEL : opt.value;
                return (
                  <SelectPrimitive.Item
                    key={itemVal}
                    value={itemVal}
                    disabled={Boolean(opt.disabled)}
                    className="relative flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-md text-xs text-fg-2 select-none cursor-pointer outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-fg data-[state=checked]:text-fg data-[state=checked]:font-medium data-[disabled]:opacity-35 data-[disabled]:cursor-not-allowed data-[disabled]:pointer-events-none"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                      {opt.badge && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] tabular-nums bg-surface-2 text-fg-3 border border-tint/[0.08]">
                          {opt.badge}
                        </span>
                      )}
                    </span>
                    <SelectPrimitive.ItemIndicator>
                      <Check className="w-3.5 h-3.5 text-brand shrink-0" />
                    </SelectPrimitive.ItemIndicator>
                  </SelectPrimitive.Item>
                );
              })}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
    </div>
  );
}
