import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import "./saas.css";
import "@/components/email/email.css";
import { AppDialogs } from "@/components/platform/dialogs";
import { CookieConsent } from "@/components/legal/cookie-consent";
import { AnalyticsTracker } from "@/components/legal/analytics-tracker";
import { AppThemeProvider } from "@/components/platform/theme";
import { ScalePodsTooltipProvider } from "@/components/email/ui/Tooltip";
import { InputLimits } from "@/components/platform/input-limits";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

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
        <html lang="en" className={`${inter.variable} antialiased`} suppressHydrationWarning>
            <head>
                {/* a file, not an inline script, so it runs on every page under the browser policy */}
                {/* eslint-disable-next-line @next/next/no-sync-scripts */}
                <script src="/theme-init.js" />
            </head>
            <body>
                {/* tooltips used across the email channel (was the email app root layout) */}
                <AppThemeProvider>
                    <ScalePodsTooltipProvider>{children}</ScalePodsTooltipProvider>
                    <AppDialogs />
                    <InputLimits />
                    <CookieConsent />
                    <AnalyticsTracker />
                </AppThemeProvider>
            </body>
        </html>
    );
}
