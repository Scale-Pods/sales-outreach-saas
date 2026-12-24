/**
 * Multi-phone priority helpers (Item 10):
 * - A lead can have up to 3 WhatsApp numbers by default (workspace setting allows up to 5).
 * - `leads.phone_e164` is ALWAYS priority 1.
 * - Fallback moves sequentially (1 -> 2 -> 3) ONLY on Meta `not_on_whatsapp` (131026) or `invalid`.
 * - Never sends to multiple numbers of the same lead in parallel.
 * - Never switches numbers for rate limits, template problems, payment/billing, or opt-outs.
 */
export type AlternatePhone = {
    number: string;
    priority: number;
};

const RETRY_NEXT_PHONE_CATEGORIES = new Set(["not_on_whatsapp", "invalid"]);

/** True only when Meta tells us this specific number isn't reachable on WhatsApp or is invalid. */
export function shouldTryNextPhone(failureCategory: string | null | undefined): boolean {
    return RETRY_NEXT_PHONE_CATEGORIES.has(String(failureCategory || "").toLowerCase());
}

/** Returns unique E.164 numbers in strict priority order (primary phone_e164 first), capped at maxPhones (1–5). */
export function orderedLeadPhones(
    lead: { phone_e164?: string | null; phone_numbers?: Array<AlternatePhone | string> | null },
    maxPhones = 3,
): string[] {
    const cap = Math.max(1, Math.min(5, Math.floor(maxPhones) || 3));
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (raw: string | null | undefined) => {
        const num = String(raw || "").trim();
        if (!num || seen.has(num)) return;
        seen.add(num);
        out.push(num);
    };

    add(lead.phone_e164);

    const extras = Array.isArray(lead.phone_numbers) ? lead.phone_numbers : [];
    const normalized = extras
        .map((item, idx) =>
            typeof item === "string"
                ? { number: item, priority: idx + 2 }
                : { number: String(item?.number || ""), priority: Number(item?.priority) || idx + 2 },
        )
        .sort((a, b) => a.priority - b.priority);

    for (const entry of normalized) {
        if (out.length >= cap) break;
        add(entry.number);
    }
    return out.slice(0, cap);
}

/** Next untried phone number for a lead, or null when all priority numbers have been tried. */
export function nextPhoneToTry(
    lead: { phone_e164?: string | null; phone_numbers?: Array<AlternatePhone | string> | null },
    triedPhones: string[] | null | undefined,
    maxPhones = 3,
): string | null {
    const tried = new Set((triedPhones ?? []).map((p) => String(p).trim()));
    for (const num of orderedLeadPhones(lead, maxPhones)) {
        if (!tried.has(num)) return num;
    }
    return null;
}
