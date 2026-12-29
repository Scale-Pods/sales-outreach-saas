/**
 * Makes a move to a lower plan real at Razorpay. A card subscription can change its plan from the next
 * period. Razorpay can't change the plan of a UPI or e-mandate subscription, so there the only way is to
 * end it with the current period, after the customer agrees, and subscribe to the lower plan afterwards.
 */
export interface PlanChangeRazorpay {
  subscriptions: {
    fetch(id: string): Promise<any>;
    update(id: string, params: any): Promise<any>;
    cancel(id: string, cancelAtCycleEnd: boolean): Promise<any>;
    cancelScheduledChanges(id: string): Promise<any>;
  };
}

export type DowngradeMethod = 'plan_change' | 'cancel_at_period_end';

export class PlanChangeError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const LIVE = ['active', 'authenticated', 'pending'];
const FIXED_PLAN_METHODS = ['upi', 'emandate', 'nach'];

const reason = (e: any): string => String(e?.error?.description || e?.description || e?.message || 'Razorpay refused the change.');

export async function scheduleDowngradeAtRazorpay(p: {
  razorpay: PlanChangeRazorpay;
  subscriptionId: string;
  /** Razorpay plan id of the lower plan; null for Free. */
  targetPlanId: string | null;
  /** The customer agreed to end the subscription with this period. */
  confirmCancel: boolean;
  paymentMethod?: string | null;
}): Promise<DowngradeMethod> {
  const { razorpay, subscriptionId } = p;
  const current = await razorpay.subscriptions.fetch(subscriptionId);
  const status = String(current?.status || '').toLowerCase();
  if (!LIVE.includes(status)) {
    throw new PlanChangeError(400, 'SUBSCRIPTION_NOT_ACTIVE', `Razorpay shows this subscription as ${status || 'unknown'}, so there is nothing to change. Press Refresh.`);
  }

  const method = String(current?.payment_method || p.paymentMethod || '').toLowerCase();
  let why = FIXED_PLAN_METHODS.includes(method)
    ? `Razorpay can't change the plan of a ${method === 'upi' ? 'UPI' : 'bank mandate'} subscription.`
    : '';

  if (p.targetPlanId && !why) {
    try {
      // A change already waiting has to be withdrawn before a new one.
      if (current?.has_scheduled_changes) await razorpay.subscriptions.cancelScheduledChanges(subscriptionId);
      await razorpay.subscriptions.update(subscriptionId, { plan_id: p.targetPlanId, schedule_change_at: 'cycle_end' });
      return 'plan_change';
    } catch (e: any) {
      // Only a refusal of the request leads to the other way; an outage is reported as it is.
      if (Number(e?.statusCode) !== 400) throw new PlanChangeError(502, 'RAZORPAY_ERROR', `Razorpay could not schedule the change: ${reason(e)}`);
      why = `Razorpay could not change the plan: ${reason(e)}`;
    }
  }

  if (!p.confirmCancel) {
    throw new PlanChangeError(409, 'CANCEL_REQUIRED', `${why ? `${why} ` : ''}Your current plan can instead end with this billing period, so it isn't charged again.`);
  }
  try {
    await razorpay.subscriptions.cancel(subscriptionId, true);
  } catch (e: any) {
    throw new PlanChangeError(502, 'RAZORPAY_ERROR', `Razorpay could not end the subscription: ${reason(e)}`);
  }
  return 'cancel_at_period_end';
}

/** Withdraws a plan change waiting at Razorpay, if there is one. Throws if Razorpay won't. */
export async function withdrawScheduledChange(razorpay: PlanChangeRazorpay, subscriptionId: string): Promise<void> {
  try {
    const current = await razorpay.subscriptions.fetch(subscriptionId);
    if (current?.has_scheduled_changes) await razorpay.subscriptions.cancelScheduledChanges(subscriptionId);
  } catch (e: any) {
    throw new PlanChangeError(502, 'RAZORPAY_ERROR', `Razorpay could not withdraw the change: ${reason(e)}`);
  }
}
