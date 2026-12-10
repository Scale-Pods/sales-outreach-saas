"use client";

import { useState } from "react";
import { LifeBuoy, Search } from "lucide-react";
import { Input, PageHeader } from "@/components/saas/ui";
import { SupportAdmin } from "@/components/admin/support-admin";
import { ACCENT } from "@/components/admin/portal/kit";

/** Every support ticket from every workspace (voice + help assistant + e-mail drawer). */
export default function SupportPage() {
    const [q, setQ] = useState("");
    return (
        <div className="space-y-5">
            <PageHeader
                icon={LifeBuoy}
                accent={ACCENT}
                eyebrow="Developer portal"
                title="Support tickets"
                description="Numbered per workspace (#1, #2…) with a platform reference (SP-…). Replies here reach the customer on Help & support and in the e-mail support drawer."
            />
            <div className="relative w-full sm:w-80">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                <Input className="!pl-8" value={q} placeholder="Search subject, e-mail, workspace, #3 or SP-12…" onChange={(e) => setQ(e.target.value)} />
            </div>
            <SupportAdmin query={q.replace(/^#/, "")} />
        </div>
    );
}
