/**
 * The paid email check in the lead upload window: what it would cost, and whether it runs.
 * It runs only when the box is on screen, ticked and affordable, so the screen and the import
 * button always say the same thing as what happens.
 */

/** How many different addresses there are to check. Rows with only a phone number have none. */
export function emailsToCheck(leads: ReadonlyArray<Record<string, unknown>>): number {
  const seen = new Set<string>();
  for (const lead of leads) {
    const email = String(lead.email ?? '').trim().toLowerCase();
    if (email.includes('@') && !email.endsWith('@phone.invalid')) seen.add(email);
  }
  return seen.size;
}

/** The most the check can cost: addresses checked in the last 30 days are free. */
export const checkCost = (count: number, rate: number): number => Math.round(count * rate * 100) / 100;

export function uploadCheck(
  leads: ReadonlyArray<Record<string, unknown>>,
  opts: { ticked: boolean; rate: number; balance: number | null }
) {
  const count = emailsToCheck(leads);
  const cost = checkCost(count, opts.rate);
  const affordable = opts.balance === null || opts.balance >= cost;
  return { count, cost, affordable, run: opts.ticked && count > 0 && affordable };
}
