import type { ReactNode } from "react";
import { WhatsAppGuideProvider } from "@/components/whatsapp/setup-guide";

/** Every WhatsApp page carries the setup guide, so it stays open while you move between them. */
export default function WhatsAppLayout({ children }: { children: ReactNode }) {
    return <WhatsAppGuideProvider>{children}</WhatsAppGuideProvider>;
}
