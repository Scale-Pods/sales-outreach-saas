/**
 * Open ScalePods AI or a support ticket from anywhere in the app. Both live in the global copilot
 * (components/ai/GlobalAiCopilotShell), so there is one place for help on every page.
 */
export type SupportPrefill = { subject?: string; message?: string; category?: string; priority?: string };

export function openHelp(detail: { tab?: "chat" | "ticket" } & SupportPrefill = {}) {
    if (detail.tab === "ticket") {
        const { tab: _tab, ...prefill } = detail;
        window.dispatchEvent(new CustomEvent("scalepods:open-support", { detail: prefill }));
    } else {
        window.dispatchEvent(new CustomEvent("scalepods:open-copilot"));
    }
}
