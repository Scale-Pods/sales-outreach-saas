/**
 * The two extras a campaign step can have: a second version to compare (A/B), and a condition on who
 * gets it. No server or browser code.
 */

/** Who a follow-up goes to, judged by what they did with the campaign's earlier messages. */
export const SEND_IF = {
    always: "Everyone who hasn't replied",
    not_read: "Only people who haven't read the last message",
    read: "Only people who read the last message",
    clicked: "Only people who clicked a link",
    not_clicked: "Only people who haven't clicked a link",
} as const;
export type SendIf = keyof typeof SEND_IF;

export const isSendIf = (v: unknown): v is Exclude<SendIf, "always"> => v === "read" || v === "not_read" || v === "clicked" || v === "not_clicked";

/** Whether someone gets this step. `read` is about the last message they were sent; `clicked` about any of them. */
export function meetsCondition(condition: string | null | undefined, did: { read: boolean; clicked: boolean }): boolean {
    if (condition === "read") return did.read;
    if (condition === "not_read") return !did.read;
    if (condition === "clicked") return did.clicked;
    if (condition === "not_clicked") return !did.clicked;
    return true;
}

export type StepVersion = { template: string; language: string; params: string[] };

/** The second version of a step, when it has one. Kept in campaign_steps.variants. */
export function versionB(variants: unknown): StepVersion | null {
    const v = Array.isArray(variants) ? (variants[0] as Partial<StepVersion> | undefined) : undefined;
    return v && typeof v.template === "string" && v.template ? { template: v.template, language: v.language || "en", params: Array.isArray(v.params) ? v.params.map(String) : [] } : null;
}

/**
 * Which version a person gets: about half each, and the same answer every time for the same person and
 * step, so a retry never swaps the message.
 */
export function versionFor(enrolmentId: string, stepOrder: number): "a" | "b" {
    let h = 2166136261;
    for (const c of `${enrolmentId}:${stepOrder}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    // the low bit of FNV follows the input's parity, so a higher one is used
    return (h >>> 15) & 1 ? "b" : "a";
}
