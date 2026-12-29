'use server';

import { currentClaims } from '@/lib/auth/current-session';
import { readConsents, saveConsents } from '@/lib/platform/consent';

async function signedInUserId() {
    const claims = await currentClaims();
    return typeof claims?.userId === 'string' ? claims.userId : null;
}

/** null when it cannot be read, so the setting is hidden rather than shown wrong. */
export async function getMarketingConsent(): Promise<boolean | null> {
    const id = await signedInUserId();
    if (!id) return null;
    return readConsents(id).then((c) => !!c.marketing).catch(() => null);
}

export async function setMarketingConsent(marketing: boolean): Promise<{ success: boolean }> {
    const id = await signedInUserId();
    if (!id) return { success: false };
    return saveConsents(id, { marketing: marketing === true })
        .then(() => ({ success: true }))
        .catch(() => ({ success: false }));
}
