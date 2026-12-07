import type { Metadata } from "next";
import "./globals.css";
import "./saas.css";
import "@/components/email/email.css";
import { ScalePodsTooltipProvider } from "@/components/email/ui/Tooltip";

export const metadata: Metadata = {
    title: "ScalePods Sales OS | AI Outreach for Email, WhatsApp & Voice",
    description: "Run email, WhatsApp and AI voice outreach from one modern sales engagement workspace.",
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="en" className="antialiased dark">
            <body>
                {/* tooltips used across the email channel (was the email app root layout) */}
                <ScalePodsTooltipProvider>{children}</ScalePodsTooltipProvider>
            </body>
        </html>
    );
}
