"use client";

import dynamic from "next/dynamic";

// the chart library loads with this page only
const WhatsAppOverview = dynamic(() => import("@/components/whatsapp/overview").then((m) => m.WhatsAppOverview), { ssr: false });

export default function WhatsAppOverviewPage() {
    return <WhatsAppOverview />;
}
