'use client';

/**
 * A dropdown written like a plain <select> (value, onChange, <option> children) but drawn as the
 * app's own menu, so it looks the same on every browser and follows the theme.
 */
import React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

// Radix items can't have "" as a value
const EMPTY = '__sp_empty__';

interface Opt {
  value: string;
  label: string;
  disabled?: boolean;
}

function readOptions(children: React.ReactNode): Opt[] {
  const out: Opt[] = [];
  React.Children.forEach(children, (child) => {
    if (Array.isArray(child)) {
      out.push(...readOptions(child));
      return;
    }
    if (!React.isValidElement(child)) return;
    const props = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode };
    if (child.type !== 'option') {
      out.push(...readOptions(props.children));
      return;
    }
    const label = React.Children.toArray(props.children).join('');
    out.push({ value: String(props.value ?? label), label, disabled: props.disabled });
  });
  return out;
}

export function FieldSelect({
  value,
  onChange,
  children,
  className = '',
  disabled,
  title,
  id,
  'aria-label': ariaLabel,
}: {
  value: string | number;
  onChange: (e: { target: { value: string } }) => void;
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  id?: string;
  'aria-label'?: string;
}) {
  const options = readOptions(children);
  const current = String(value ?? '');
  return (
    <SelectPrimitive.Root
      value={current === '' ? EMPTY : current}
      disabled={disabled}
      onValueChange={(next) => {
        const real = next === EMPTY ? '' : next;
        // inside a <form> Radix can report "" while options load: only pass on a real choice
        if (options.some((o) => o.value === real)) onChange({ target: { value: real } });
      }}
    >
      <SelectPrimitive.Trigger
        id={id}
        title={title}
        aria-label={ariaLabel}
        className={twMerge(
          'inline-flex items-center justify-between gap-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
          className.replace(/\b(pr-\d+|truncate|cursor-pointer)\b/g, ''),
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          <SelectPrimitive.Value />
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-fg-3" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={5}
          collisionPadding={10}
          className="z-[1000] min-w-[var(--radix-select-trigger-width)] max-w-xs max-h-[min(320px,var(--radix-select-content-available-height))] overflow-y-auto rounded-lg border border-tint/[0.08] bg-surface py-1 shadow-2xl animate-popover-enter"
        >
          <SelectPrimitive.Viewport className="p-0.5">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value || EMPTY}
                value={o.value === '' ? EMPTY : o.value}
                disabled={o.disabled}
                className="relative flex cursor-pointer select-none items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-xs text-fg-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-fg data-[state=checked]:font-medium data-[state=checked]:text-fg data-[disabled]:pointer-events-none data-[disabled]:opacity-35"
              >
                <span className="truncate">
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                </span>
                <SelectPrimitive.ItemIndicator>
                  <Check className="w-3.5 h-3.5 shrink-0 text-brand" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
