/** Maqsam has no billing API: the phone line is estimated from the rate on the customer's contract. */
export type MaqsamRate = { perMinuteAed: number | null; monthlyRentAed: number | null };
export const AED_PER_USD = 3.6725;
