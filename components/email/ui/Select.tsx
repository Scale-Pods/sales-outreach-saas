'use client';

import React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';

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
    <div className={`relative inline-block ${className}`}>
      <SelectPrimitive.Root
        value={safeValue}
        onValueChange={(nextVal) => onValueChange(nextVal === EMPTY_SENTINEL ? '' : nextVal)}
        disabled={disabled}
      >
        <SelectPrimitive.Trigger
          className={
            triggerClassName ||
            `w-full min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-white/[0.16] text-xs text-zinc-100 whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 ${
              disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
            }`
          }
        >
          <span className="min-w-0 flex-1 text-left truncate">
            <SelectPrimitive.Value placeholder={placeholder}>
              {selectedOption ? selectedOption.label : placeholder}
            </SelectPrimitive.Value>
          </span>
          <SelectPrimitive.Icon asChild>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>

        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            position="popper"
            sideOffset={5}
            align={align === 'right' ? 'end' : 'start'}
            collisionPadding={10}
            className={`z-[120] min-w-[var(--radix-select-trigger-width)] max-w-xs max-h-60 overflow-y-auto rounded-lg bg-[#101013] border border-white/[0.08] py-1 shadow-2xl animate-popover-enter ${menuClassName}`}
          >
            <SelectPrimitive.Viewport className="p-0.5">
              {options.map((opt) => {
                const itemVal = opt.value === '' ? EMPTY_SENTINEL : opt.value;
                return (
                  <SelectPrimitive.Item
                    key={itemVal}
                    value={itemVal}
                    disabled={Boolean(opt.disabled)}
                    className="relative flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-md text-xs text-zinc-300 select-none cursor-pointer outline-none data-[highlighted]:bg-[#16161A] data-[highlighted]:text-white data-[state=checked]:text-white data-[state=checked]:font-medium data-[disabled]:opacity-35 data-[disabled]:cursor-not-allowed data-[disabled]:pointer-events-none"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                      {opt.badge && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] tabular-nums bg-[#16161A] text-zinc-400 border border-white/[0.08]">
                          {opt.badge}
                        </span>
                      )}
                    </span>
                    <SelectPrimitive.ItemIndicator>
                      <Check className="w-3.5 h-3.5 text-blue-500 shrink-0" />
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
