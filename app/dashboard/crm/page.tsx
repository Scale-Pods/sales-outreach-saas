import { Suspense } from "react";
import { CrmPage } from "@/components/crm/crm-page";

/**
 * The Sales CRM, for email and WhatsApp alike. It used to be a tab of the Email pages; that address
 * (/dashboard/email?tab=crm) still arrives here. ?lead=<id> opens a contact and ?deal=<id> a deal.
 */
export default function Page() {
    return (
        <Suspense fallback={null}>
            <CrmPage />
        </Suspense>
    );
}
