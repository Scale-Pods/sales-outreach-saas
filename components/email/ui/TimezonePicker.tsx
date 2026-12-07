'use client';

import React, { useMemo, useState } from 'react';
import { Globe, Search, Check, ChevronDown } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from './Popover';
import { formatTimezoneDisplay, getAllTimezoneOptions } from '@/lib/email/timezones';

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
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs bg-[#0a0b0d] border transition-colors text-left ${
            open
              ? 'border-blue-500 text-white'
              : 'border-[#1e222b] hover:border-white/[0.2] text-zinc-100'
          } ${className}`}
        >
          <span className="flex items-center gap-2 min-w-0 truncate">
            <Globe className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="truncate">{currentLabel}</span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-500 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-zinc-300' : ''
            }`}
          />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-[340px] max-w-[calc(100vw-2rem)] p-0 overflow-hidden">
        <div className="p-2 border-b border-white/[0.08] bg-[#09090B]/70 flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <input
            type="text"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search city, country, EST, UTC+5..."
            className="w-full bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none"
          />
        </div>

        <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
          {filteredOptions.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              No IANA timezone matches &ldquo;{search}&rdquo;
            </div>
          ) : (
            filteredOptions.map((opt) => {
              const isSelected = opt.value === value;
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
                      ? 'bg-blue-600/20 text-blue-300 font-medium'
                      : 'text-zinc-300 hover:bg-[#18181B] hover:text-white'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
