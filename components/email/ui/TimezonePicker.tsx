'use client';

import React, { useMemo, useState } from 'react';
import { Globe, Search, Check, ChevronDown } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from './Popover';
import { currentZoneName, formatTimezoneDisplay, getAllTimezoneOptions } from '@/lib/email/timezones';

export interface TimezonePickerProps {
  value: string;
  onValueChange: (tz: string) => void;
  className?: string;
  ariaLabel?: string;
}

export function TimezonePicker({
  value,
  onValueChange,
  className = '',
  ariaLabel = 'Select timezone',
}: TimezonePickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const allOptions = useMemo(() => getAllTimezoneOptions(), []);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allOptions.slice(0, 80);
    return allOptions.filter((o) => o.searchText.includes(q)).slice(0, 80);
  }, [allOptions, search]);

  const currentLabel = useMemo(() => formatTimezoneDisplay(value), [value]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          aria-expanded={open}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs bg-canvas border transition-colors text-left ${
            open
              ? 'border-brand text-fg'
              : 'border-line hover:border-tint/[0.2] text-fg'
          } ${className}`}
        >
          <span className="flex items-center gap-2 min-w-0 truncate">
            <Globe className="w-3.5 h-3.5 text-brand shrink-0" />
            <span className="truncate">{currentLabel}</span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-fg-3 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-fg-2' : ''
            }`}
          />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-[340px] max-w-[calc(100vw-2rem)] p-0 overflow-hidden">
        <div className="p-2 border-b border-tint/[0.08] bg-canvas/70 flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-fg-3 shrink-0" />
          <input
            type="text"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search city, country, EST, UTC+5..."
            className="w-full bg-transparent text-xs text-fg placeholder-fg-3 focus:outline-none"
          />
        </div>

        <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
          {filteredOptions.length === 0 ? (
            <div className="py-6 text-center text-xs text-fg-3">
              No time zone matches &ldquo;{search}&rdquo;. Try a city or a country.
            </div>
          ) : (
            filteredOptions.map((opt) => {
              const isSelected = opt.value === currentZoneName(value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onValueChange(opt.value);
                    setOpen(false);
                    setSearch('');
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-md text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-brand/20 text-brand font-medium'
                      : 'text-fg-2 hover:bg-surface-2 hover:text-fg'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-brand shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
