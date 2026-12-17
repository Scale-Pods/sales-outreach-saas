/**
 * Unified Timezone, Business-Hours Validation & Scheduling Engine (Slice 25A)
 *
 * Single source of truth for:
 *  - DST-safe timezone conversions (`getLocalParts`, `makeZonedDate`)
 *  - Business-hours defaults (`Mon–Fri`, `09:00`–`17:00`, `60s` min gap / `180s` jitter)
 *  - Strict campaign settings validation & compliance warnings
 *  - Cross-mode scheduling (`relative`, `window` intersection, `exact` + global-window check)
 *  - Mode 2 conflict detection & Mode 3 past-timestamp / out-of-window diagnostics
 */

import { isValidIanaTimezone } from './timezones';

export type ScheduleMode = 'relative' | 'window' | 'exact';

export const DEFAULT_BUSINESS_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
export const DEFAULT_WINDOW_START = '09:00';
export const DEFAULT_WINDOW_END = '17:00';
export const DEFAULT_MIN_DELAY_SECONDS = 60;
export const DEFAULT_MAX_DELAY_JITTER_SECONDS = 180;

export interface CampaignScheduleConfig {
  timezone: string;
  send_days: string[];
  send_window_start: string;
  send_window_end: string;
}

export interface StepScheduleConfig {
  id?: string;
  step_order: number;
  schedule_mode: ScheduleMode;
  delay_days: number;
  delay_hours: number;
  delay_minutes?: number;
  allowed_days?: string[] | null;
  window_start?: string | null;
  window_end?: string | null;
  exact_send_at?: string | Date | null;
  respect_global_window?: boolean | null;
}

export interface ComputeNextSendAtParams {
  step: StepScheduleConfig;
  campaign: CampaignScheduleConfig;
  referenceTime?: Date;
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string; // 'mon' | 'tue' | ...
}

export function normalizeWeekdayList(days: unknown): string[] {
  if (!Array.isArray(days)) return [];
  const valid = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  const out: string[] = [];
  for (const raw of days) {
    const norm = String(raw || '').toLowerCase().trim().slice(0, 3);
    if (valid.has(norm) && !out.includes(norm)) {
      out.push(norm);
    }
  }
  return out;
}

export function parseTimeToMinutes(timeStr: string | null | undefined, fallback: number): number {
  if (!timeStr || typeof timeStr !== 'string' || !timeStr.includes(':')) return fallback;
  const [hStr, mStr] = timeStr.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return h * 60 + m;
}

export function formatMinutesAsHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Extracts calendar & clock parts strictly in `timeZone` using Intl.DateTimeFormat.
 */
export function getLocalParts(date: Date, timeZone: string = 'Asia/Kolkata'): ZonedParts {
  const tz = isValidIanaTimezone(timeZone) ? timeZone : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const weekday = (map.weekday || '').toLowerCase().slice(0, 3);
  let hour = parseInt(map.hour, 10);
  if (hour === 24) hour = 0;
  const minute = parseInt(map.minute, 10);
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);

  return { year, month, day, hour, minute, weekday };
}

export const getZonedParts = getLocalParts;

/**
 * Constructs a UTC Date representing (year, month 1..12, day, hour, minute) inside `timeZone`.
 * Runs a 2-pass convergence check so DST transitions resolve accurately without 1-hour drift.
 */
export function makeZonedDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string = 'Asia/Kolkata'
): Date {
  const tz = isValidIanaTimezone(timeZone) ? timeZone : 'UTC';
  const targetTotalMins = Date.UTC(year, month - 1, day, hour, minute, 0) / 60000;

  let candidate = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  for (let pass = 0; pass < 3; pass++) {
    const actual = getLocalParts(candidate, tz);
    const actualMins =
      Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0) / 60000;
    const diffMins = actualMins - targetTotalMins;
    if (diffMins === 0) break;
    candidate = new Date(candidate.getTime() - diffMins * 60000);
  }
  return candidate;
}

/**
 * Checks whether an instant falls inside the Campaign Global Dispatch Window.
 */
export function isWithinCampaignWindow(
  campaign: Partial<CampaignScheduleConfig>,
  now: Date = new Date()
): boolean {
  const tz = campaign.timezone || 'Asia/Kolkata';
  const zoned = getLocalParts(now, tz);
  const allowedDays = normalizeWeekdayList(
    campaign.send_days && campaign.send_days.length > 0
      ? campaign.send_days
      : [...DEFAULT_BUSINESS_DAYS]
  );

  if (!allowedDays.includes(zoned.weekday)) {
    return false;
  }

  const startMins = parseTimeToMinutes(campaign.send_window_start, 9 * 60);
  const endMins = parseTimeToMinutes(campaign.send_window_end, 17 * 60);
  const currentMins = zoned.hour * 60 + zoned.minute;
  return currentMins >= startMins && currentMins <= endMins;
}

/**
 * Finds the nearest valid sending timestamp >= `candidate` inside the allowed days & HH:MM window.
 */
export function nextValidWindowSlot(params: {
  candidate: Date;
  timeZone: string;
  allowedDays: string[];
  windowStartMins: number;
  windowEndMins: number;
}): Date {
  const { candidate, timeZone, allowedDays, windowStartMins, windowEndMins } = params;
  const tz = isValidIanaTimezone(timeZone) ? timeZone : 'Asia/Kolkata';
  const safeDays = allowedDays.length > 0 ? allowedDays : [...DEFAULT_BUSINESS_DAYS];
  const startHour = Math.floor(windowStartMins / 60);
  const startMinute = windowStartMins % 60;

  const parts = getLocalParts(candidate, tz);
  const candidateMinutes = parts.hour * 60 + parts.minute;

  if (safeDays.includes(parts.weekday)) {
    if (candidateMinutes < windowStartMins) {
      return makeZonedDate(parts.year, parts.month, parts.day, startHour, startMinute, tz);
    }
    if (candidateMinutes <= windowEndMins) {
      return candidate;
    }
  }

  // Advance day-by-day up to 14 days cleanly in wall calendar dates (DST safe)
  for (let offset = 1; offset <= 14; offset++) {
    const dayProbe = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offset, 12, 0, 0));
    const dayParts = getLocalParts(dayProbe, tz);
    if (safeDays.includes(dayParts.weekday)) {
      return makeZonedDate(dayParts.year, dayParts.month, dayParts.day, startHour, startMinute, tz);
    }
  }

  return candidate;
}

export function nextValidGlobalWindowStart(
  date: Date,
  campaign: Partial<CampaignScheduleConfig>
): Date {
  const tz = campaign.timezone || 'Asia/Kolkata';
  const allowedDays = normalizeWeekdayList(
    campaign.send_days && campaign.send_days.length > 0
      ? campaign.send_days
      : [...DEFAULT_BUSINESS_DAYS]
  );
  const windowStartMins = parseTimeToMinutes(campaign.send_window_start, 9 * 60);
  const windowEndMins = parseTimeToMinutes(campaign.send_window_end, 17 * 60);

  return nextValidWindowSlot({
    candidate: date,
    timeZone: tz,
    allowedDays,
    windowStartMins,
    windowEndMins,
  });
}

/**
 * Checks whether a Mode 2 (`window`) step conflicts with the Campaign Global Dispatch Window.
 */
export function detectStepWindowConflict(
  step: Partial<StepScheduleConfig>,
  campaign: Partial<CampaignScheduleConfig>
): {
  hasConflict: boolean;
  message: string | null;
  effectiveDays: string[];
  effectiveStartMins: number;
  effectiveEndMins: number;
} {
  const globalDays = normalizeWeekdayList(
    campaign.send_days && campaign.send_days.length > 0
      ? campaign.send_days
      : [...DEFAULT_BUSINESS_DAYS]
  );
  const globalStart = parseTimeToMinutes(campaign.send_window_start, 9 * 60);
  const globalEnd = parseTimeToMinutes(campaign.send_window_end, 17 * 60);
  const tz = campaign.timezone || 'Asia/Kolkata';

  if (step.schedule_mode !== 'window') {
    return {
      hasConflict: false,
      message: null,
      effectiveDays: globalDays,
      effectiveStartMins: globalStart,
      effectiveEndMins: globalEnd,
    };
  }

  const stepDays = normalizeWeekdayList(
    step.allowed_days && step.allowed_days.length > 0 ? step.allowed_days : globalDays
  );
  const stepStart = parseTimeToMinutes(step.window_start, globalStart);
  const stepEnd = parseTimeToMinutes(step.window_end, globalEnd);

  if (stepEnd <= stepStart) {
    return {
      hasConflict: true,
      message: 'Step Window End Time must be later than Step Window Start Time.',
      effectiveDays: [],
      effectiveStartMins: stepStart,
      effectiveEndMins: stepEnd,
    };
  }

  if (stepDays.length === 0) {
    return {
      hasConflict: true,
      message: 'Select at least one allowed sending day for this window step.',
      effectiveDays: [],
      effectiveStartMins: stepStart,
      effectiveEndMins: stepEnd,
    };
  }

  const effectiveDays = stepDays.filter((d) => globalDays.includes(d));
  const effectiveStartMins = Math.max(stepStart, globalStart);
  const effectiveEndMins = Math.min(stepEnd, globalEnd);

  if (effectiveDays.length === 0 || effectiveStartMins >= effectiveEndMins) {
    const globalDaysStr = globalDays.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(', ');
    const winStr = `${formatMinutesAsHHMM(globalStart)}–${formatMinutesAsHHMM(globalEnd)} ${tz}`;
    return {
      hasConflict: true,
      message: `Conflicts with Campaign Global Window (${globalDaysStr}, ${winStr}) — this step can never dispatch.`,
      effectiveDays: [],
      effectiveStartMins,
      effectiveEndMins,
    };
  }

  return {
    hasConflict: false,
    message: null,
    effectiveDays,
    effectiveStartMins,
    effectiveEndMins,
  };
}

/**
 * Checks whether an Exact Date & Time step falls outside the Campaign Global Dispatch Window.
 */
export function inspectExactStepGlobalWindow(
  exactSendAt: string | Date | null | undefined,
  campaign: Partial<CampaignScheduleConfig>
): {
  isPast: boolean;
  outsideGlobalWindow: boolean;
  localFormatted: string | null;
} {
  if (!exactSendAt) {
    return { isPast: false, outsideGlobalWindow: false, localFormatted: null };
  }
  const d = new Date(exactSendAt);
  if (Number.isNaN(d.getTime())) {
    return { isPast: false, outsideGlobalWindow: false, localFormatted: null };
  }
  const tz = campaign.timezone || 'Asia/Kolkata';
  const localFormatted = d.toLocaleString('en-US', {
    timeZone: isValidIanaTimezone(tz) ? tz : 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return {
    isPast: d.getTime() <= Date.now(),
    outsideGlobalWindow: !isWithinCampaignWindow(campaign, d),
    localFormatted,
  };
}

/**
 * Checks whether `now` falls inside a step's Specific Day / Window constraints
 * intersected with the Campaign Global Window.
 */
export function isWithinStepWindow(
  step: StepScheduleConfig,
  campaignTimezoneOrConfig: string | Partial<CampaignScheduleConfig>,
  now: Date = new Date()
): boolean {
  if (step.schedule_mode !== 'window') return true;
  const campaign: Partial<CampaignScheduleConfig> =
    typeof campaignTimezoneOrConfig === 'string'
      ? { timezone: campaignTimezoneOrConfig }
      : campaignTimezoneOrConfig;

  const tz = campaign.timezone || 'Asia/Kolkata';
  const conflict = detectStepWindowConflict(step, campaign);
  if (conflict.hasConflict) return false;

  const zoned = getLocalParts(now, tz);
  if (!conflict.effectiveDays.includes(zoned.weekday)) {
    return false;
  }

  const currentMins = zoned.hour * 60 + zoned.minute;
  return currentMins >= conflict.effectiveStartMins && currentMins <= conflict.effectiveEndMins;
}

/**
 * Unified Pure Scheduling Engine:
 * Computes next_send_at UTC Date across Modes 1 (`relative`), 2 (`window`), and 3 (`exact`).
 */
export function computeNextSendAt({
  step,
  campaign,
  referenceTime = new Date(),
}: ComputeNextSendAtParams): Date {
  const tz = campaign.timezone || 'Asia/Kolkata';

  // Mode 3: Exact Date & Time
  if (step.schedule_mode === 'exact') {
    if (!step.exact_send_at) {
      return nextValidGlobalWindowStart(referenceTime, campaign);
    }
    const target = new Date(step.exact_send_at);
    const effectiveBase =
      target.getTime() > referenceTime.getTime() ? target : new Date(referenceTime);
    if (step.respect_global_window === false) {
      return effectiveBase;
    }
    return nextValidGlobalWindowStart(effectiveBase, campaign);
  }

  const totalDelayMinutes =
    Math.max(0, step.delay_days || 0) * 24 * 60 +
    Math.max(0, step.delay_hours || 0) * 60 +
    Math.max(0, step.delay_minutes || 0);
  const candidateTime = new Date(referenceTime.getTime() + totalDelayMinutes * 60 * 1000);

  // Mode 2: Window (intersect step window & global window)
  if (step.schedule_mode === 'window') {
    const conflict = detectStepWindowConflict(step, campaign);
    if (conflict.hasConflict) {
      return nextValidGlobalWindowStart(candidateTime, campaign);
    }
    return nextValidWindowSlot({
      candidate: candidateTime,
      timeZone: tz,
      allowedDays: conflict.effectiveDays,
      windowStartMins: conflict.effectiveStartMins,
      windowEndMins: conflict.effectiveEndMins,
    });
  }

  // Mode 1: Relative
  return nextValidGlobalWindowStart(candidateTime, campaign);
}

/**
 * Validates campaign schedule settings (used by frontend AND POST/PATCH API routes).
 */
export function validateCampaignSettings(input: {
  timezone?: string | null;
  send_days?: unknown;
  send_window_start?: string | null;
  send_window_end?: string | null;
  min_delay_seconds?: unknown;
  max_delay_seconds?: unknown;
  max_delay_jitter_seconds?: unknown;
}): {
  valid: boolean;
  error: string | null;
  complianceWarnings: string[];
} {
  if (input.timezone !== undefined && input.timezone !== null && !isValidIanaTimezone(input.timezone)) {
    return {
      valid: false,
      error: `Invalid IANA timezone: "${input.timezone}".`,
      complianceWarnings: [],
    };
  }

  const days = normalizeWeekdayList(
    input.send_days !== undefined ? input.send_days : [...DEFAULT_BUSINESS_DAYS]
  );
  if (days.length === 0) {
    return {
      valid: false,
      error: 'Select at least one allowed sending day.',
      complianceWarnings: [],
    };
  }

  const startMins = parseTimeToMinutes(input.send_window_start ?? DEFAULT_WINDOW_START, 9 * 60);
  const endMins = parseTimeToMinutes(input.send_window_end ?? DEFAULT_WINDOW_END, 17 * 60);

  if (endMins <= startMins) {
    return {
      valid: false,
      error: 'Window End Time must be later than Window Start Time.',
      complianceWarnings: [],
    };
  }

  const minDelay =
    input.min_delay_seconds !== undefined && input.min_delay_seconds !== null
      ? Number(input.min_delay_seconds)
      : DEFAULT_MIN_DELAY_SECONDS;
  if (!Number.isFinite(minDelay) || minDelay < 10) {
    return {
      valid: false,
      error: 'Min Delay Between Sends must be at least 10 seconds.',
      complianceWarnings: [],
    };
  }

  if (input.max_delay_jitter_seconds !== undefined && input.max_delay_jitter_seconds !== null) {
    const jitter = Number(input.max_delay_jitter_seconds);
    if (!Number.isFinite(jitter) || jitter < minDelay) {
      return {
        valid: false,
        error: 'Max Random Jitter (seconds) must be greater than or equal to Min Delay (seconds).',
        complianceWarnings: [],
      };
    }
  }

  if (input.max_delay_seconds !== undefined && input.max_delay_seconds !== null) {
    const maxDelay = Number(input.max_delay_seconds);
    if (!Number.isFinite(maxDelay) || maxDelay < minDelay) {
      return {
        valid: false,
        error: 'Max Delay Between Sends must be greater than or equal to Min Delay Between Sends.',
        complianceWarnings: [],
      };
    }
  }

  const complianceWarnings: string[] = [];
  const hasWeekend = days.includes('sat') || days.includes('sun');
  const isAfterHours = startMins < 8 * 60 || endMins > 19 * 60;
  if (hasWeekend || isAfterHours) {
    complianceWarnings.push(
      'Weekend or after-hours outreach can increase spam complaints and violate local B2B norms in strict regions (EU/UK/DE/FR).'
    );
  }

  return {
    valid: true,
    error: null,
    complianceWarnings,
  };
}

/**
 * Format a human-readable schedule badge for a campaign step
 */
export function formatStepScheduleBadge(step: StepScheduleConfig, timeZone?: string): string {
  if (step.schedule_mode === 'exact') {
    if (!step.exact_send_at) return 'Exact: Not configured';
    const date = new Date(step.exact_send_at);
    return `Exact: ${date.toLocaleString('en-US', {
      ...(timeZone && isValidIanaTimezone(timeZone) ? { timeZone } : {}),
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }

  const d = step.delay_days || 0;
  const h = step.delay_hours || 0;
  const m = step.delay_minutes || 0;

  if (step.step_order === 1 && d === 0 && h === 0 && m === 0 && step.schedule_mode === 'relative') {
    return 'First Touch (Global Window)';
  }

  let delayStr = '';
  if (d > 0) delayStr += `+${d}d `;
  if (h > 0) delayStr += `+${h}h `;
  if (m > 0) delayStr += `+${m}m `;
  if (!delayStr) delayStr = 'Immediate ';

  if (step.schedule_mode === 'window') {
    const days =
      step.allowed_days && step.allowed_days.length > 0
        ? step.allowed_days.map((day) => day.toUpperCase()).join('/')
        : 'Days';
    const window = `${step.window_start || DEFAULT_WINDOW_START}–${step.window_end || DEFAULT_WINDOW_END}`;
    return `${delayStr.trim()} · ${days} ${window}`;
  }

  return `${delayStr.trim()} · Global Window`;
}

/**
 * Computes initial next_send_at ISO string for Step 1 pending leads when enrolling
 * or updating Step 1 schedule. Returns null for immediate Step 1 sends inside the window.
 */
export function computeStepOneInitialNextSendAt(
  step1: StepScheduleConfig | null | undefined,
  campaign: CampaignScheduleConfig,
  referenceTime: Date = new Date()
): string | null {
  if (!step1) return null;
  const hasDelay =
    (step1.delay_days || 0) > 0 ||
    (step1.delay_hours || 0) > 0 ||
    (step1.delay_minutes || 0) > 0;

  if (step1.schedule_mode === 'exact' && step1.exact_send_at) {
    return computeNextSendAt({ step: step1, campaign, referenceTime }).toISOString();
  }

  if (step1.schedule_mode === 'window' || hasDelay) {
    return computeNextSendAt({
      step: step1,
      campaign,
      referenceTime,
    }).toISOString();
  }

  return null;
}

/**
 * Sequence preview: where each step would land if the campaign started at `startAt`,
 * and whether a step's wait ends on a day the campaign (or step window) does not send.
 *
 * The dispatcher already rolls such a send forward to the next allowed day via
 * computeNextSendAt / nextValidGlobalWindowStart. This preview only explains that move
 * to the user (editor note + start-campaign warning). It never changes send times.
 */
export interface StepSendPreview {
  index: number;
  step_order: number;
  sendAt: Date;
  sendWeekday: string;
  waitEndsAt: Date | null;
  waitEndsWeekday: string | null;
  /** True when the wait ended on a day that is not allowed and the send moved to a later day. */
  moved: boolean;
  /** True when that skipped day is Saturday or Sunday. */
  movedOffWeekend: boolean;
  /** Short note for the editor, e.g. "Wait ends on Saturday, so it sends Monday, Dec 21." */
  note: string | null;
}

const WEEKDAY_LONG: Record<string, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

export function weekdayLongName(day: string | null | undefined): string {
  return (day && WEEKDAY_LONG[day]) || '';
}

function localDateKey(date: Date, tz: string): string {
  const p = getLocalParts(date, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

export function previewSequenceSendDays(
  steps: StepScheduleConfig[] | null | undefined,
  campaign: Partial<CampaignScheduleConfig>,
  startAt: Date = new Date()
): StepSendPreview[] {
  const list = [...(steps || [])].sort((a, b) => (a.step_order || 0) - (b.step_order || 0));
  if (list.length === 0) return [];
  const tzRaw = campaign.timezone || 'Asia/Kolkata';
  const tz = isValidIanaTimezone(tzRaw) ? tzRaw : 'Asia/Kolkata';
  const fullCampaign: CampaignScheduleConfig = {
    timezone: tz,
    send_days: normalizeWeekdayList(
      campaign.send_days && campaign.send_days.length > 0 ? campaign.send_days : [...DEFAULT_BUSINESS_DAYS]
    ),
    send_window_start: campaign.send_window_start || DEFAULT_WINDOW_START,
    send_window_end: campaign.send_window_end || DEFAULT_WINDOW_END,
  };

  const out: StepSendPreview[] = [];
  let reference = startAt;

  list.forEach((step, index) => {
    let sendAt: Date;
    let waitEndsAt: Date | null = null;
    let allowedDays = fullCampaign.send_days;
    let isImmediateFirst = false;

    if (step.schedule_mode === 'exact') {
      sendAt = computeNextSendAt({ step, campaign: fullCampaign, referenceTime: reference });
      waitEndsAt = step.exact_send_at ? new Date(step.exact_send_at) : null;
      if (step.respect_global_window === false) waitEndsAt = null;
    } else {
      const totalMinutes =
        Math.max(0, step.delay_days || 0) * 24 * 60 +
        Math.max(0, step.delay_hours || 0) * 60 +
        Math.max(0, step.delay_minutes || 0);
      waitEndsAt = new Date(reference.getTime() + totalMinutes * 60 * 1000);
      isImmediateFirst = index === 0 && totalMinutes === 0;
      if (step.schedule_mode === 'window') {
        const conflict = detectStepWindowConflict(step, fullCampaign);
        if (!conflict.hasConflict) allowedDays = conflict.effectiveDays;
      }
      if (index === 0) {
        const iso = computeStepOneInitialNextSendAt(step, fullCampaign, reference);
        sendAt = iso ? new Date(iso) : nextValidGlobalWindowStart(reference, fullCampaign);
      } else {
        sendAt = computeNextSendAt({ step, campaign: fullCampaign, referenceTime: reference });
      }
    }

    const sendWeekday = getLocalParts(sendAt, tz).weekday;
    const waitEndsWeekday = waitEndsAt ? getLocalParts(waitEndsAt, tz).weekday : null;
    const moved = Boolean(
      waitEndsAt &&
        waitEndsWeekday &&
        !allowedDays.includes(waitEndsWeekday) &&
        localDateKey(waitEndsAt, tz) !== localDateKey(sendAt, tz)
    );
    const movedOffWeekend = moved && (waitEndsWeekday === 'sat' || waitEndsWeekday === 'sun');

    let note: string | null = null;
    if (moved) {
      const dateLabel = sendAt.toLocaleDateString('en-US', {
        timeZone: tz,
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      });
      const why = movedOffWeekend ? 'weekends are off' : `${weekdayLongName(waitEndsWeekday)} is off`;
      note = isImmediateFirst
        ? `Starting on ${weekdayLongName(waitEndsWeekday)} means the first email waits until ${dateLabel} (${why}).`
        : step.schedule_mode === 'exact'
        ? `The chosen date is a ${weekdayLongName(waitEndsWeekday)}, so it sends ${dateLabel} instead (${why}).`
        : `Wait ends on ${weekdayLongName(waitEndsWeekday)}, so it sends ${dateLabel} instead (${why}).`;
    }

    out.push({
      index,
      step_order: step.step_order,
      sendAt,
      sendWeekday,
      waitEndsAt,
      waitEndsWeekday,
      moved,
      movedOffWeekend,
      note,
    });
    reference = sendAt;
  });

  return out;
}
