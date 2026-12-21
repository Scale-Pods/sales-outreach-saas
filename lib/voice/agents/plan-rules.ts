import { HttpError } from "@/lib/platform/api";
import type { TierLimits } from "@/lib/platform/plan-limits";
import type { AgentRow } from "./agent";

const ADVANCED = ["llmProvider", "model", "temperature", "interruption", "backgroundSound"] as const;

/**
 * Applies the plan to an agent save (`patch` is edited in place).
 * Advanced settings are quietly kept as they were; premium analysis and alerts are refused out loud.
 */
export function keepWithinPlan(limits: TierLimits, current: AgentRow, patch: Record<string, unknown>) {
    const config = patch.config as AgentRow["config"] | undefined;
    if (config && !limits.advancedSettings) {
        const kept = config as unknown as Record<string, unknown>;
        for (const k of ADVANCED) kept[k] = (current.config as unknown as Record<string, unknown>)[k] ?? kept[k];
        // a Dialnexa agent's model is the same kind of setting
        if (config.dialnexa) config.dialnexa = { ...config.dialnexa, llmId: current.config.dialnexa?.llmId, llmName: current.config.dialnexa?.llmName };
    }
    // handing a call to a human is a paid feature: on Free it is always off, whatever was sent
    if (config && !limits.callTransfer) config.tools = { ...config.tools, transfer: false };
    const next = patch.analysis as AgentRow["analysis"] | undefined;
    if (!next) return;
    const was = current.analysis;
    const added = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null) && !!(Array.isArray(a) ? a.length : a);
    const more = (what: string) => new HttpError(402, `${what} on the Growth plan and above. Upgrade your plan in Billing.`);
    if (!limits.customAnalysis) {
        if (!next.preset_id && was?.preset_id) throw more("Your own call-analysis stages are");
        if (added(next.alert_emails, was?.alert_emails)) throw more("Hot-lead e-mail alerts are");
    }
    if (!limits.integrations && (added(next.alert_webhook_url, was?.alert_webhook_url) || added(next.crm_webhook_url, was?.crm_webhook_url))) throw more("Webhooks are");
}
