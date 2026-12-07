'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, ChevronDown, Clock, AlertTriangle } from 'lucide-react';
import { Select } from './Select';
import { Popover, PopoverTrigger, PopoverContent } from './Popover';
import { getLocalParts, makeZonedDate } from '@/lib/email/schedule-engine';

export interface DateTimePickerProps {
  value: string | null;
  onValueChange: (isoString: string | null) => void;
  placeholder?: string;
  timeZone?: string;
  disablePast?: boolean;
  className?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function toSafeDate(val: string | null): Date | null {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatTriggerLabel(val: string | null, placeholder: string, timeZone?: string): string {
  const d = toSafeDate(val);
  if (!d) return placeholder;
  return d.toLocaleString('en-US', {
    ...(timeZone ? { timeZone } : {}),
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface WallDateTime {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

export interface WallDay {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

function addWallDays(base: WallDay, deltaDays: number): WallDay {
  const shifted = new Date(Date.UTC(base.year, base.month - 1, base.day + deltaDays, 12, 0, 0));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function getWallDayOfWeek(day: WallDay): number {
  return new Date(Date.UTC(day.year, day.month - 1, day.day, 12, 0, 0)).getUTCDay();
}

function buildMonthGrid(year: number, month1Based: number): Array<{ wall: WallDay; inMonth: boolean }> {
  const startDayOfWeek = new Date(Date.UTC(year, month1Based - 1, 1, 12, 0, 0)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month1Based, 0, 12, 0, 0)).getUTCDate();
  const prevMonthAnchor: WallDay =
    month1Based === 1 ? { year: year - 1, month: 12, day: 1 } : { year, month: month1Based - 1, day: 1 };
  const prevMonthDays = new Date(Date.UTC(prevMonthAnchor.year, prevMonthAnchor.month, 0, 12, 0, 0)).getUTCDate();
  const nextMonthAnchor: WallDay =
    month1Based === 12 ? { year: year + 1, month: 1, day: 1 } : { year, month: month1Based + 1, day: 1 };

  const cells: Array<{ wall: WallDay; inMonth: boolean }> = [];

  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    cells.push({
      wall: { year: prevMonthAnchor.year, month: prevMonthAnchor.month, day: prevMonthDays - i },
      inMonth: false,
    });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      wall: { year, month: month1Based, day: d },
      inMonth: true,
    });
  }

  const remaining = 42 - cells.length;
  for (let d = 1; d <= remaining; d++) {
    cells.push({
      wall: { year: nextMonthAnchor.year, month: nextMonthAnchor.month, day: d },
      inMonth: false,
    });
  }

  return cells;
}

function compareWallDays(a: WallDay, b: WallDay): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function isSameWallDay(a: WallDay, b: WallDay): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

export function DateTimePicker({
  value,
  onValueChange,
  placeholder = 'Select date & time...',
  timeZone,
  disablePast = true,
  className = '',
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);

  const tz = timeZone || 'Asia/Kolkata';
  const instantToWall = (instant: Date): WallDateTime => {
    const zp = getLocalParts(instant, tz);
    return {
      year: zp.year,
      month: zp.month,
      day: zp.day,
      hour: zp.hour,
      minute: zp.minute,
    };
  };
  const wallToInstant = (wall: WallDateTime): Date =>
    makeZonedDate(wall.year, wall.month, wall.day, wall.hour, wall.minute, tz);

  const defaultFuture = (): WallDateTime => {
    const w = instantToWall(new Date(Date.now() + 900_000)); // +15 mins rounded to next 5m
    const rem = w.minute % 5;
    if (rem === 0) return w;
    const added = instantToWall(new Date(wallToInstant(w).getTime() + (5 - rem) * 60_000));
    return added;
  };

  const initialWall = instantToWall(toSafeDate(value) || new Date(Date.now() + 900_000));
  const [viewYear, setViewYear] = useState(initialWall.year);
  const [viewMonth, setViewMonth] = useState(initialWall.month); // 1..12
  const [draftWall, setDraftWall] = useState<WallDateTime>(initialWall);

  // Sync draft state whenever popover opens
  useEffect(() => {
    if (!open) return;
    const saved = toSafeDate(value);
    const minTs = Date.now() + 120_000;
    const base =
      saved && (!disablePast || saved.getTime() >= minTs)
        ? instantToWall(saved)
        : defaultFuture();
    setDraftWall(base);
    setViewYear(base.year);
    setViewMonth(base.month);
  }, [open, value, tz, disablePast]);

  const nowInstant = new Date();
  const nowWall = instantToWall(nowInstant);
  const minAllowedInstantMs = nowInstant.getTime() + 120_000; // require >= +2 minutes ahead in tz

  const draftHour24 = draftWall.hour;
  const draftMinute = draftWall.minute;
  const draftPeriod: 'AM' | 'PM' = draftHour24 >= 12 ? 'PM' : 'AM';
  const draftHour12 = draftHour24 % 12 === 0 ? 12 : draftHour24 % 12;

  const isWallTimeInPast = (candidateWall: WallDateTime): boolean => {
    if (!disablePast) return false;
    return wallToInstant(candidateWall).getTime() < minAllowedInstantMs;
  };

  const isDraftPast = isWallTimeInPast(draftWall);

  const updateDraftTime = (hour12: number, minute: number, period: 'AM' | 'PM') => {
    let h24 = hour12 % 12;
    if (period === 'PM') h24 += 12;
    setDraftWall((prev) => ({
      ...prev,
      hour: h24,
      minute,
    }));
  };

  const applyPreset = (targetWall: WallDateTime) => {
    setDraftWall(targetWall);
    setViewYear(targetWall.year);
    setViewMonth(targetWall.month);
  };

  const handleSelectDay = (dayWall: WallDay) => {
    if (disablePast && compareWallDays(dayWall, nowWall) < 0) {
      return;
    }
    let nextWall: WallDateTime = {
      year: dayWall.year,
      month: dayWall.month,
      day: dayWall.day,
      hour: draftWall.hour,
      minute: draftWall.minute,
    };
    // If selecting today while previous time was earlier than now+2m, bump to +15m cleanly
    if (disablePast && isWallTimeInPast(nextWall)) {
      const bumped = defaultFuture();
      nextWall = {
        ...nextWall,
        hour: bumped.hour,
        minute: bumped.minute,
      };
    }
    setDraftWall(nextWall);
    setViewYear(dayWall.year);
    setViewMonth(dayWall.month);
  };

  const prevMonthDisabled =
    disablePast &&
    (viewYear < nowWall.year ||
      (viewYear === nowWall.year && viewMonth <= nowWall.month));

  const prevMonth = () => {
    if (prevMonthDisabled) return;
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const cells = buildMonthGrid(viewYear, viewMonth);

  // Same-day AM period check
  const isTodaySelected = isSameWallDay(draftWall, nowWall);
  const amDisabledToday = disablePast && isTodaySelected && nowWall.hour >= 12;

  const isHour12PastOnSelectedDay = (h12: number, period: 'AM' | 'PM'): boolean => {
    if (!disablePast || !isTodaySelected) return false;
    let h24 = h12 % 12;
    if (period === 'PM') h24 += 12;
    return wallToInstant({ ...draftWall, hour: h24, minute: 59 }).getTime() < minAllowedInstantMs;
  };

  const isMinutePastOnSelectedHour = (minVal: number): boolean => {
    if (!disablePast || !isTodaySelected) return false;
    return wallToInstant({ ...draftWall, minute: minVal }).getTime() < minAllowedInstantMs;
  };

  // Presets computed strictly in campaign's target timezone & filtered against past timestamps
  const presets = useMemo(() => {
    const rawPresets: Array<{ label: string; build: () => WallDateTime }> = [
      {
        label: 'In 15 Mins',
        build: () => instantToWall(new Date(Date.now() + 15 * 60_000)),
      },
      {
        label: 'In 1 Hour',
        build: () => instantToWall(new Date(Date.now() + 3600_000)),
      },
      {
        label: 'Today 5:00 PM',
        build: () => ({ year: nowWall.year, month: nowWall.month, day: nowWall.day, hour: 17, minute: 0 }),
      },
      {
        label: 'Tomorrow 9:00 AM',
        build: () => ({ ...addWallDays(nowWall, 1), hour: 9, minute: 0 }),
      },
      {
        label: 'In 2 Days 9 AM',
        build: () => ({ ...addWallDays(nowWall, 2), hour: 9, minute: 0 }),
      },
      {
        label: 'Next Monday 9 AM',
        build: () => {
          const dow = getWallDayOfWeek(nowWall);
          const delta = ((1 + 7 - dow) % 7) || 7;
          return { ...addWallDays(nowWall, delta), hour: 9, minute: 0 };
        },
      },
      {
        label: 'In 1 Week',
        build: () => ({ ...addWallDays(nowWall, 7), hour: 9, minute: 0 }),
      },
    ];

    return rawPresets.filter((p) => {
      if (!disablePast) return true;
      return wallToInstant(p.build()).getTime() >= minAllowedInstantMs;
    });
  }, [tz, disablePast, open]);

  return (
    <div className={`relative ${className}`}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-expanded={open}
            aria-label={placeholder}
            data-testid="exact-datetime-trigger"
            className={`w-full sm:w-80 flex items-center justify-between gap-2.5 px-3.5 py-2 rounded-lg text-xs tabular-nums bg-[#16161A] border transition-colors ${
              open
                ? 'border-blue-500 text-white'
                : 'border-white/[0.08] hover:border-white/[0.16] text-zinc-100'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <CalendarClock className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span className={value ? 'text-white' : 'text-zinc-500'}>
                {formatTriggerLabel(value, placeholder, tz)}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-zinc-500 transition-transform duration-150 shrink-0 ${
                open ? 'rotate-180 text-zinc-300' : ''
              }`}
            />
          </button>
        </PopoverTrigger>

        <PopoverContent align="start" className="w-[520px] max-w-[calc(100vw-2rem)] overflow-visible p-0">
          <div className="flex flex-col sm:flex-row">
            {/* Left Presets Rail */}
            <div className="sm:w-40 border-b sm:border-b-0 sm:border-r border-white/[0.08] bg-[#09090B]/60 p-2 flex sm:flex-col gap-1 overflow-x-auto">
              <div className="hidden sm:block px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Quick Schedule
              </div>
              {presets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset.build())}
                  className="px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-300 hover:text-white hover:bg-[#16161A] transition-colors whitespace-nowrap shrink-0"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Right Calendar + Time Grid */}
            <div className="flex-1 p-3 space-y-2">
              {/* Month Navigation */}
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={prevMonth}
                  disabled={prevMonthDisabled}
                  className="p-1 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-400 hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs font-semibold text-white tracking-wide">
                  {MONTH_NAMES[viewMonth - 1]} {viewYear}
                </span>
                <button
                  type="button"
                  onClick={nextMonth}
                  className="p-1 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-400 hover:text-white transition-colors"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Weekday Headers */}
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="text-[10px] font-medium text-zinc-500 uppercase py-0.5"
                  >
                    {wd}
                  </div>
                ))}

                {/* Day Cells */}
                {cells.map((cell, idx) => {
                  const isSelected = isSameWallDay(cell.wall, draftWall);
                  const isToday = isSameWallDay(cell.wall, nowWall);
                  const isPastDay =
                    disablePast && compareWallDays(cell.wall, nowWall) < 0;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={isPastDay}
                      aria-disabled={isPastDay}
                      onClick={() => handleSelectDay(cell.wall)}
                      className={`h-7 rounded-md text-xs tabular-nums transition-colors ${
                        isPastDay
                          ? 'text-zinc-700 opacity-35 cursor-not-allowed'
                          : isSelected
                          ? 'bg-blue-600 text-white font-semibold'
                          : isToday
                          ? 'bg-[#16161A] border border-blue-500/60 text-blue-300 font-medium'
                          : cell.inMonth
                          ? 'text-zinc-200 hover:bg-[#16161A]'
                          : 'text-zinc-600 hover:bg-[#16161A]/60'
                      }`}
                    >
                      {cell.wall.day}
                    </button>
                  );
                })}
              </div>

              {/* Time Selector Strip */}
              <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                  <Clock className="w-3.5 h-3.5 text-zinc-500" />
                  <span>Send Time ({tz.split('/').pop()?.replace('_', ' ')})</span>
                </span>

                <div className="flex items-center gap-1.5">
                  <Select
                    value={String(draftHour12)}
                    onValueChange={(v) =>
                      updateDraftTime(parseInt(v, 10), draftMinute, draftPeriod)
                    }
                    className="w-16"
                    triggerClassName="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-[#16161A] border border-white/[0.08] text-xs tabular-nums text-white"
                    options={[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => ({
                      value: String(h),
                      label: isHour12PastOnSelectedDay(h, draftPeriod)
                        ? `${String(h).padStart(2, '0')} (past)`
                        : String(h).padStart(2, '0'),
                      disabled: isHour12PastOnSelectedDay(h, draftPeriod),
                    }))}
                  />
                  <span className="text-zinc-500 tabular-nums text-xs">:</span>
                  <Select
                    value={String(draftMinute - (draftMinute % 5))}
                    onValueChange={(v) =>
                      updateDraftTime(draftHour12, parseInt(v, 10), draftPeriod)
                    }
                    className="w-16"
                    triggerClassName="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-[#16161A] border border-white/[0.08] text-xs tabular-nums text-white"
                    options={[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => ({
                      value: String(m),
                      label: String(m).padStart(2, '0'),
                      disabled: isMinutePastOnSelectedHour(m),
                    }))}
                  />

                  <div className="inline-flex rounded-md bg-[#09090B] border border-white/[0.08] p-0.5 ml-1">
                    {(['AM', 'PM'] as const).map((p) => {
                      const periodDisabled = p === 'AM' && amDisabledToday;
                      return (
                        <button
                          key={p}
                          type="button"
                          disabled={periodDisabled}
                          onClick={() => updateDraftTime(draftHour12, draftMinute, p)}
                          className={`px-2 py-0.5 rounded text-[11px] tabular-nums font-semibold transition-colors ${
                            periodDisabled
                              ? 'text-zinc-700 opacity-40 cursor-not-allowed'
                              : draftPeriod === p
                              ? 'bg-blue-600 text-white'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {isDraftPast && (
                <div className="flex items-center gap-1.5 text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-md px-2.5 py-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Choose a time at least 2 minutes ahead in {tz}.</span>
                </div>
              )}
            </div>
          </div>

          {/* Footer Action Strip */}
          <div className="px-3.5 py-2.5 border-t border-white/[0.08] bg-[#09090B]/50 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onValueChange(null);
                setOpen(false);
              }}
              className="text-xs font-medium text-rose-400 hover:text-rose-300 transition-colors"
            >
              Clear
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-white bg-[#16161A] border border-white/[0.08] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDraftPast}
                onClick={() => {
                  onValueChange(wallToInstant(draftWall).toISOString());
                  setOpen(false);
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Apply
              </button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
