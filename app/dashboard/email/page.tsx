import { redirect } from "next/navigation";
import EmailApp from "@/components/email/EmailApp";
import { CRM_PATH } from "@/lib/crm/shared";
import { COPILOT_PATH } from "@/lib/ai/business-profile";

/**
 * Email channel: the full email product (inboxes, campaigns, leads, Unibox, reports, AI agents,
 * AI copilot, settings). Sections are chosen with ?tab=… from the dashboard sidebar (Email group).
 * The CRM and the AI copilot settings serve every channel and have their own pages; their old
 * addresses still work.
 * Code: components/email, lib/email, app/api/email.
 */
export default async function EmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const params = await searchParams;
    if (params.tab === "crm") {
        const rest = new URLSearchParams();
        for (const key of ["lead", "deal"]) if (typeof params[key] === "string") rest.set(key, params[key]);
        redirect(rest.size ? `${CRM_PATH}?${rest}` : CRM_PATH);
    }
    if (params.tab === "ai-settings" || params.tab === "copilot") {
        // a link to a sidebar chat keeps working
        const rest = new URLSearchParams();
        for (const key of ["aiSession", "aiMsg"]) if (typeof params[key] === "string") rest.set(key, params[key]);
        redirect(rest.size ? `${COPILOT_PATH}?${rest}` : COPILOT_PATH);
    }
    return <EmailApp />;
}
