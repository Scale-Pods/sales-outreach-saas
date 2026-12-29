'use client';

import React from 'react';
import { Check } from 'lucide-react';

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Custom accessible Checkbox component replacing raw native browser checkboxes.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  disabled = false,
  id,
  ariaLabel,
  className = '',
}: CheckboxProps) {
  return (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) {
          onCheckedChange(!checked);
        }
      }}
      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 transition-colors border focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
        checked
          ? 'bg-brand-solid border-brand-solid text-white'
          : 'bg-surface-2 border-tint/[0.45] hover:border-tint/[0.7] text-transparent'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${className}`}
    >
      <Check className={`w-3 h-3 stroke-[2.5] transition-opacity ${checked ? 'opacity-100' : 'opacity-0'}`} />
    </button>
  );
}
