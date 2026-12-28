import { CopilotPage } from "@/components/copilot/copilot-page";

/**
 * AI copilot settings, for email and WhatsApp alike. It used to be a tab of the Email pages; that
 * address (/dashboard/email?tab=ai-settings) still arrives here.
 */
export default function Page() {
    return <CopilotPage />;
}
