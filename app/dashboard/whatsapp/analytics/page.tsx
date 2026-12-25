"use client";

import dynamic from "next/dynamic";

// the chart library loads with this page only
const WhatsAppAnalytics = dynamic(() => import("@/components/whatsapp/analytics").then((m) => m.WhatsAppAnalytics), { ssr: false });

export default function WhatsAppAnalyticsPage() {
    return <WhatsAppAnalytics />;
}
