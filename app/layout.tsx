import type { Metadata } from "next";
import "./globals.css";
import "./saas.css";
import "@/components/email/email.css";
import { AppDialogs } from "@/components/platform/dialogs";
import { CookieConsent } from "@/components/legal/cookie-consent";
import { AppThemeProvider } from "@/components/platform/theme";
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
        <html lang="en" className="antialiased" suppressHydrationWarning>
            <body>
                {/* tooltips used across the email channel (was the email app root layout) */}
                <AppThemeProvider>
                    <ScalePodsTooltipProvider>{children}</ScalePodsTooltipProvider>
                    <AppDialogs />
                    <CookieConsent />
                </AppThemeProvider>
            </body>
        </html>
    );
}
