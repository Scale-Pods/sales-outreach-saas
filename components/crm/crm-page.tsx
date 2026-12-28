"use client";

import { useSearchParams } from "next/navigation";
import { SupabaseCrmView } from "@/components/email/SupabaseCrmView";
import { PageHeader } from "@/components/saas/ui";

export function CrmPage() {
    const sp = useSearchParams();
    return (
        <div className="mx-auto w-full max-w-[1800px] space-y-5">
            <PageHeader title="Sales CRM" description="Deals, follow-ups and contacts from email and WhatsApp, in one place." />
            {/* the same styles the screen had inside the Email pages */}
            <div className="email-app text-fg" style={{ background: "transparent" }}>
                <SupabaseCrmView openLeadId={sp.get("lead")} openDealId={sp.get("deal")} />
            </div>
        </div>
    );
}
