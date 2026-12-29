/**
 * Which billing period a workspace is in, and the credits that come with it.
 *
 * A paying workspace follows its Razorpay subscription: allowances start again, and plan credits are added,
 * only when a renewal is recorded. Everyone else gets a month that starts on the day the account was created.
 */
import { billingPeriod } from '@/lib/platform/plan-period';

export interface CycleSubscription {
  plan_slug?: string | null;
  subscription_status?: string | null;
  razorpay_subscription_id?: string | null;
  current_period_start?: string | null;
  current_period_end?: string | null;
}

export interface AllowanceWindow {
  start: Date;
  end: Date;
  /** True when the window is a paid subscription period. */
  paid: boolean;
}

const time = (v?: string | null) => (v ? new Date(v).getTime() : NaN);

/** A subscription that is being paid for, or was cancelled with paid time left. */
export function isPaidSubscription(sub: CycleSubscription | null | undefined, now = new Date()): boolean {
  if (!sub || !sub.plan_slug || sub.plan_slug === 'free') return false;
  if (['active', 'authenticated', 'pending'].includes(sub.subscription_status || '')) return true;
  return sub.subscription_status === 'cancelled' && time(sub.current_period_end) > now.getTime();
}

export function allowanceWindow(
  sub: CycleSubscription | null | undefined,
  createdAt: string | null | undefined,
  now = new Date()
): AllowanceWindow {
  const start = time(sub?.current_period_start);
  if (isPaidSubscription(sub, now) && Number.isFinite(start)) {
    const end = time(sub!.current_period_end);
    return {
      start: new Date(start),
      end: new Date(Number.isFinite(end) && end > start ? end : billingPeriod(new Date(start), new Date(start)).next),
      paid: true,
    };
  }
  const { start: from, next } = billingPeriod(createdAt, now);
  return { start: from, end: next, paid: false };
}

const DAY = 86_400_000;

/**
 * What to do with a monthly counter whose stored reset time is `storedResetsAt`:
 * null = nothing; reset = start counting again; otherwise only move the date shown.
 * A paid period that has ended without a recorded renewal never resets by time alone.
 */
export function cycleRollover(
  window: AllowanceWindow,
  storedResetsAt: string | null | undefined,
  now = new Date()
): { reset: boolean; resetsAt: string } | null {
  const end = window.end.getTime();
  if (end <= now.getTime()) return null;
  const stored = time(storedResetsAt);
  const resetsAt = window.end.toISOString();
  if (!Number.isFinite(stored)) return { reset: false, resetsAt };
  if (Math.abs(stored - end) < 60_000) return null;
  // The stored time has passed, or a new paid period has started around it (a renewal recorded a little early).
  const renewed = stored <= now.getTime() || (window.paid && window.start.getTime() >= stored - 2 * DAY);
  return { reset: renewed, resetsAt };
}

/** One grant per subscription and billing period. */
export const paidCycleKey = (subscriptionId: string, periodStart: Date | string) =>
  `${subscriptionId}:${Math.floor(new Date(periodStart).getTime() / 1000)}`;
