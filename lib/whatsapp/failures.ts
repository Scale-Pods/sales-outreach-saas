/**
 * What a Meta error code means for outreach: a plain reason, what kind of problem it is, whether a
 * retry can help and after how long, and one line of guidance for the person (shown on hover).
 * Source: Meta's WhatsApp error code reference. Meta asks apps to go by the code, not the title.
 *
 * Meta's Cloud API has no supported way to check if a number is on WhatsApp before sending. Error
 * 131026 after a send is the signal, so that number is marked and skipped from then on.
 */
export type FailureCategory =
    | "not_on_whatsapp"
    | "marketing_opt_out"
    | "marketing_limit"
    | "rate_limit"
    | "window_closed"
    | "template"
    | "account"
    | "billing"
    | "temporary"
    | "invalid"
    | "unknown";

export type FailureInfo = {
    code: number | null;
    category: FailureCategory;
    reason: string;
    guidance: string;
    /** hours before trying again; null means retrying won't help */
    retryAfterHours: number | null;
    /** the number itself shouldn't get campaign messages any more */
    stopLead: boolean;
};

const TABLE: Record<number, Omit<FailureInfo, "code">> = {
    131026: {
        category: "not_on_whatsapp",
        reason: "Not delivered: the number isn't on WhatsApp, or its WhatsApp is out of date.",
        guidance: "Meta can't tell which. Reach this lead by email or a call instead. Campaigns skip this number from now on.",
        retryAfterHours: null,
        stopLead: true,
    },
    131050: {
        category: "marketing_opt_out",
        reason: "The person turned off marketing messages from businesses.",
        guidance: "Don't send marketing templates to them. A reply from them opens a 24-hour window for normal chat.",
        retryAfterHours: null,
        stopLead: true,
    },
    131049: {
        category: "marketing_limit",
        reason: "Meta held this marketing message to protect the person from too many business messages.",
        guidance: "Meta says to wait at least 24 hours; sending again sooner fails the same way. Try a more useful message, or a utility template.",
        retryAfterHours: 24,
        stopLead: false,
    },
    131047: {
        category: "window_closed",
        reason: "More than 24 hours since their last message, so only a template can be sent.",
        guidance: "Send an approved template; normal text works again once they reply.",
        retryAfterHours: null,
        stopLead: false,
    },
    131056: {
        category: "rate_limit",
        reason: "Too many messages to this person in a short time.",
        guidance: "Wait a little before the next one. Other leads aren't affected.",
        retryAfterHours: 1,
        stopLead: false,
    },
    130429: {
        category: "rate_limit",
        reason: "Your number hit Meta's sending speed limit.",
        guidance: "Messages go out again shortly. Spread large campaigns over more hours.",
        retryAfterHours: 1,
        stopLead: false,
    },
    80007: { category: "rate_limit", reason: "Your WhatsApp account hit Meta's rate limit.", guidance: "Try again later, or send less often.", retryAfterHours: 1, stopLead: false },
    4: { category: "rate_limit", reason: "The app hit Meta's call limit.", guidance: "Try again later.", retryAfterHours: 1, stopLead: false },
    131048: {
        category: "account",
        reason: "Meta is limiting sends from your number, often after blocks or spam reports.",
        guidance: "Check the number's quality in WhatsApp Manager before sending more; sending now makes it worse.",
        retryAfterHours: 24,
        stopLead: false,
    },
    131063: {
        category: "account",
        reason: "Meta no longer sends marketing templates through Cloud API for this account.",
        guidance: "Onboard to Meta's Marketing Messages API in WhatsApp Manager, then retry.",
        retryAfterHours: null,
        stopLead: false,
    },
    131031: { category: "account", reason: "Your WhatsApp account is restricted by Meta.", guidance: "Open WhatsApp Manager to see why. Nothing can be sent until Meta lifts it.", retryAfterHours: null, stopLead: false },
    368: { category: "account", reason: "Your WhatsApp account is restricted or disabled for a policy issue.", guidance: "Open WhatsApp Manager to see why.", retryAfterHours: null, stopLead: false },
    133010: { category: "account", reason: "Your number isn't registered with WhatsApp's Cloud API.", guidance: "Reconnect the number on the WhatsApp settings page.", retryAfterHours: null, stopLead: false },
    190: { category: "account", reason: "The WhatsApp login expired.", guidance: "Reconnect the number on the WhatsApp settings page.", retryAfterHours: null, stopLead: false },
    10: { category: "account", reason: "The app lost permission to send from this number.", guidance: "Reconnect the number on the WhatsApp settings page.", retryAfterHours: null, stopLead: false },
    131005: { category: "account", reason: "A permission is missing.", guidance: "Reconnect the number on the WhatsApp settings page.", retryAfterHours: null, stopLead: false },
    131042: { category: "billing", reason: "Meta couldn't charge your WhatsApp account.", guidance: "Add or fix the payment method in Meta Billing, then retry.", retryAfterHours: 6, stopLead: false },
    132000: { category: "template", reason: "The template got the wrong number of values.", guidance: "Edit the campaign step so every {{n}} has a value.", retryAfterHours: null, stopLead: false },
    132001: { category: "template", reason: "The template isn't approved or doesn't exist in that language.", guidance: "Check the template on the Templates tab.", retryAfterHours: null, stopLead: false },
    132007: { category: "template", reason: "The template breaks a WhatsApp policy.", guidance: "Write a new template.", retryAfterHours: null, stopLead: false },
    132015: { category: "template", reason: "Meta paused the template for low quality.", guidance: "Edit it to be more useful, then use it again once approved.", retryAfterHours: null, stopLead: false },
    132016: { category: "template", reason: "Meta permanently disabled the template.", guidance: "Create a new template with different wording.", retryAfterHours: null, stopLead: false },
    131021: { category: "invalid", reason: "You tried to message your own number.", guidance: "Remove this number from the lead.", retryAfterHours: null, stopLead: true },
    131008: { category: "invalid", reason: "Meta said a value was missing.", guidance: "Check the message or campaign step.", retryAfterHours: null, stopLead: false },
    131009: { category: "invalid", reason: "Meta said a value was invalid.", guidance: "Check the message or campaign step.", retryAfterHours: null, stopLead: false },
    131051: { category: "invalid", reason: "That message type isn't supported.", guidance: "Send text or a template.", retryAfterHours: null, stopLead: false },
    131016: { category: "temporary", reason: "WhatsApp was briefly unavailable.", guidance: "It's safe to retry soon.", retryAfterHours: 1, stopLead: false },
    131057: { category: "temporary", reason: "Your WhatsApp account is in maintenance.", guidance: "It's safe to retry in a few hours.", retryAfterHours: 3, stopLead: false },
    131000: { category: "unknown", reason: "Meta reported an unknown error.", guidance: "Retrying usually works. If it keeps failing, contact support.", retryAfterHours: 6, stopLead: false },
};

/** Reads a Meta error code out of a stored message, e.g. "(#131026) Message undeliverable" or our own text. */
export function parseMetaCode(text: string | null | undefined): number | null {
    const m = String(text || "").match(/(?:\(#|code[ :=]+|#)(\d{1,6})\b/i);
    return m ? Number(m[1]) : null;
}

export function describeFailure(code: number | null | undefined, rawMessage?: string | null): FailureInfo {
    const c = typeof code === "number" && Number.isFinite(code) ? code : parseMetaCode(rawMessage);
    if (c !== null && TABLE[c]) return { code: c, ...TABLE[c] };
    if (/opted out/i.test(String(rawMessage))) {
        return { code: c, category: "marketing_opt_out", reason: "This number opted out of your WhatsApp messages.", guidance: "They sent STOP or pressed the opt-out button. Don't message them again.", retryAfterHours: null, stopLead: true };
    }
    if (/valid WhatsApp number/i.test(String(rawMessage))) {
        return { code: c, category: "invalid", reason: "The phone number isn't a valid number.", guidance: "Fix the lead's phone number, including the country code.", retryAfterHours: null, stopLead: true };
    }
    if (/needs attention|connect it again|can't be read|isn't connected/i.test(String(rawMessage))) {
        return { code: c, category: "account", reason: String(rawMessage), guidance: "Open the WhatsApp settings page and fix the connection, then retry.", retryAfterHours: null, stopLead: false };
    }
    return { code: c, category: "unknown", reason: rawMessage ? String(rawMessage).slice(0, 300) : "The message wasn't delivered.", guidance: "Retrying usually works. If it keeps failing, contact support.", retryAfterHours: 6, stopLead: false };
}

/** Suggested waits offered when retrying failed leads by hand. */
export const RETRY_CHOICES_HOURS = [1, 6, 24, 72, 168] as const;

/** Why an enrolment stopped or waits, in words for the person: Meta's reason, or our own where we stopped it. */
export function enrolmentReason(r: { failure_code?: number | null; failure_category?: string | null; last_error?: string | null }): Omit<FailureInfo, "code" | "stopLead" | "category"> & { category: string } {
    const own = String(r.last_error || "").trim();
    if (r.failure_category === "handoff") return { category: "handoff", reason: own || "Stopped by a person.", guidance: "Lift the handoff on the conversation to send again.", retryAfterHours: null };
    if (r.failure_category === "missing_field") {
        const what = own.replace(/^Skipped: /, "");
        return { category: "missing_field", reason: what ? `Skipped: ${what}` : "Skipped: a value was missing.", guidance: "Add it to the lead, or choose other text for it in the step, then retry.", retryAfterHours: 0 };
    }
    if (r.failure_category === "no_opt_in") return { category: "no_opt_in", reason: "There's no record that they agreed to get WhatsApp messages.", guidance: "Record how they agreed (open their chat, or press Start on the campaign), then retry.", retryAfterHours: 0 };
    const info = describeFailure(r.failure_code ?? null, own || null);
    if (r.failure_category === "not_on_whatsapp" && /so they were stopped\.$/.test(own)) return { ...info, category: "not_on_whatsapp", reason: own, guidance: "Add another number for this lead, or reach them by email or a call." };
    return { category: r.failure_category || info.category, reason: info.reason, guidance: info.guidance, retryAfterHours: info.retryAfterHours };
}
