import EmailApp from "@/components/email/EmailApp";

/**
 * Email channel: the full email product (inboxes, campaigns, leads, Unibox, CRM, reports, AI agents,
 * AI copilot, settings). Sections are chosen with ?tab=… from the dashboard sidebar (Email group).
 * Code: components/email, lib/email, app/api/email.
 */
export default function EmailPage() {
    return <EmailApp />;
}
