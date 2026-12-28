import { redirect } from "next/navigation";
import EmailApp from "@/components/email/EmailApp";
import { CRM_PATH } from "@/lib/crm/shared";

/**
 * Email channel: the full email product (inboxes, campaigns, leads, Unibox, reports, AI agents,
 * AI copilot, settings). Sections are chosen with ?tab=… from the dashboard sidebar (Email group).
 * The CRM serves every channel and has its own page; its old address still works.
 * Code: components/email, lib/email, app/api/email.
 */
export default async function EmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const params = await searchParams;
    if (params.tab === "crm") {
        const rest = new URLSearchParams();
        for (const key of ["lead", "deal"]) if (typeof params[key] === "string") rest.set(key, params[key]);
        redirect(rest.size ? `${CRM_PATH}?${rest}` : CRM_PATH);
    }
    return <EmailApp />;
}
