'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Clock, ChevronDown, Check } from 'lucide-react';

export interface TimePickerProps {
  value: string; // "HH:mm" (24h)
  onValueChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

function parse24h(hhmm: string): { hour12: number; minute: number; period: 'AM' | 'PM' } {
  const parts = (hhmm || '09:00').split(':');
  const h24 = Math.max(0, Math.min(23, parseInt(parts[0] || '9', 10) || 0));
  const m = Math.max(0, Math.min(59, parseInt(parts[1] || '0', 10) || 0));
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute: m, period };
}

function format24h(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  let h24 = hour12 % 12;
  if (period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function formatDisplay12h(hhmm: string): string {
  const { hour12, minute, period } = parse24h(hhmm);
  return `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES_5 = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

const QUICK_TIMES = [
  { label: '08:00 AM', val: '08:00' },
  { label: '09:00 AM', val: '09:00' },
  { label: '12:00 PM', val: '12:00' },
  { label: '05:00 PM', val: '17:00' },
  { label: '06:00 PM', val: '18:00' },
];

export function TimePicker({
  value,
  onValueChange,
  ariaLabel,
  className = '',
}: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const parsed = parse24h(value || '09:00');

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel || 'Select time'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-mono bg-[#18181B] border transition-colors ${
          open
            ? 'border-[#2563EB] text-white'
            : 'border-[#27272A] hover:border-zinc-600 text-zinc-100'
        }`}
      >
        <span className="flex items-center gap-2 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span>{formatDisplay12h(value || '09:00')}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-500 transition-transform duration-150 shrink-0 ${
            open ? 'rotate-180 text-zinc-300' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 z-[90] mt-1.5 w-72 rounded-xl bg-[#111113] border border-[#27272A] shadow-2xl p-3 space-y-3 animate-popover-enter">
          <div className="flex items-center justify-between border-b border-[#27272A] pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Select Time
            </span>
            <div className="inline-flex rounded-md bg-[#09090B] border border-[#27272A] p-0.5">
              {(['AM', 'PM'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onValueChange(format24h(parsed.hour12, parsed.minute, p))}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold transition-colors ${
                    parsed.period === p
                      ? 'bg-[#2563EB] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider mb-1.5">
                Hour
              </div>
              <div className="grid grid-cols-4 gap-1">
                {HOURS_12.map((h) => {
                  const selected = parsed.hour12 === h;
                  return (
                    <button
                      key={h}
                      type="button"
                      onClick={() => onValueChange(format24h(h, parsed.minute, parsed.period))}
                      className={`py-1 rounded text-[11px] font-mono transition-colors ${
                        selected
                          ? 'bg-[#2563EB] text-white font-semibold'
                          : 'bg-[#18181B] text-zinc-300 hover:bg-zinc-800 border border-[#27272A]/60'
                      }`}
                    >
                      {String(h).padStart(2, '0')}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider mb-1.5">
                Minute
              </div>
              <div className="grid grid-cols-4 gap-1">
                {MINUTES_5.map((m) => {
                  const selected = parsed.minute === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onValueChange(format24h(parsed.hour12, m, parsed.period))}
                      className={`py-1 rounded text-[11px] font-mono transition-colors ${
                        selected
                          ? 'bg-[#2563EB] text-white font-semibold'
                          : 'bg-[#18181B] text-zinc-300 hover:bg-zinc-800 border border-[#27272A]/60'
                      }`}
                    >
                      {String(m).padStart(2, '0')}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-[#27272A]">
            {QUICK_TIMES.map((qt) => (
              <button
                key={qt.val}
                type="button"
                onClick={() => {
                  onValueChange(qt.val);
                  setOpen(false);
                }}
                className={`px-2 py-1 rounded text-[10px] font-mono border transition-colors ${
                  value === qt.val
                    ? 'bg-[#2563EB]/20 border-[#2563EB] text-blue-300'
                    : 'bg-[#18181B] border-[#27272A] text-zinc-400 hover:text-white'
                }`}
              >
                {qt.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="ml-auto px-2.5 py-1 rounded bg-[#2563EB] hover:bg-blue-500 text-white text-[11px] font-medium inline-flex items-center gap-1"
            >
              <Check className="w-3 h-3" />
              <span>Done</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
