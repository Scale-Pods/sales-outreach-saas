/** Browser side of /api/email/account/mfa. Each call throws with a readable message when it fails. */
export interface TotpFactor {
  id: string;
  friendly_name?: string;
}

async function call(body: Record<string, unknown>): Promise<any> {
  const res = await fetch('/api/email/account/mfa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) throw new Error(json?.error || `Two-step sign-in failed (error ${res.status}). Please try again.`);
  return json;
}

export const listTotpFactors = async (): Promise<TotpFactor[]> => (await call({ action: 'factors' })).factors || [];

export const enrollTotp = async (label: 'account' | 'ops'): Promise<{ id: string; qr_code: string; secret: string }> =>
  (await call({ action: 'enroll', label })).enrollment;

export const verifyTotp = async (factorId: string, code: string): Promise<void> => {
  await call({ action: 'verify', factorId, code });
};

export const removeTotp = async (factorId: string): Promise<void> => {
  await call({ action: 'remove', factorId });
};
