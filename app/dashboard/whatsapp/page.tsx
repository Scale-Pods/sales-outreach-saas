"use client";

import { ChannelOverview } from "@/components/channels/channel-pages";
import { WhatsAppGettingStarted } from "@/components/whatsapp/getting-started";
import { WhatsAppNumberHealth } from "@/components/whatsapp/number-health";

export default function WhatsAppOverviewPage() {
    return (
        <ChannelOverview
            channel="whatsapp"
            top={
                <div className="space-y-5">
                    <WhatsAppGettingStarted />
                    <WhatsAppNumberHealth />
                </div>
            }
        />
    );
}
