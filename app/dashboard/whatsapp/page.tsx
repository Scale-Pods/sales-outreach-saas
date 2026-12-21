"use client";

import { ChannelOverview } from "@/components/channels/channel-pages";
import { WhatsAppGettingStarted } from "@/components/whatsapp/getting-started";

export default function WhatsAppOverviewPage() {
    return <ChannelOverview channel="whatsapp" top={<WhatsAppGettingStarted />} />;
}
