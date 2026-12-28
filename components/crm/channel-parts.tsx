"use client";

import { Mail } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { CHANNEL_LABEL, type DealChannel } from "@/lib/crm/shared";
import type { CrmWhatsAppMessage } from "@/lib/crm/server";

export function ChannelBadge({ channel }: { channel: DealChannel }) {
    const Icon = channel === "whatsapp" ? FaWhatsapp : Mail;
    return (
        <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                channel === "whatsapp" ? "bg-success/10 text-success" : "bg-brand/10 text-brand"
            }`}
        >
            <Icon size={10} />
            {CHANNEL_LABEL[channel]}
        </span>
    );
}

export function WhatsAppMessage({ message }: { message: CrmWhatsAppMessage }) {
    return (
        <div className="space-y-1.5 rounded-lg border border-tint/[0.07] bg-surface p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                    <ChannelBadge channel="whatsapp" />
                    <span className="truncate font-medium text-fg">
                        {message.direction === "inbound" ? `From: ${message.contact}` : `Sent to: ${message.contact}`}
                        {message.status === "failed" ? " (not sent)" : ""}
                    </span>
                </span>
                <span className="shrink-0 text-[10px] text-fg-3">{new Date(message.sent_at).toLocaleString()}</span>
            </div>
            <div className="line-clamp-4 whitespace-pre-wrap text-fg-2">{message.body}</div>
        </div>
    );
}
