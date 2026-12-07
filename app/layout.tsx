import type { Metadata } from "next";
import "./globals.css";
import "./saas.css";
import "@/components/email/email.css";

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
            <body>{children}</body>
        </html>
    );
}
