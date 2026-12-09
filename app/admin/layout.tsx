import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isPlatformAdmin, payload } from "@/lib/admin/server";
import { db, supabaseConfigured } from "@/lib/supabase/admin";
import { PortalShell } from "@/components/admin/portal/shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "ScalePods · Developer portal", robots: { index: false, follow: false } };

/** Developer portal (/admin): only the emails in PLATFORM_ADMIN_EMAILS get in. Email pages add their own 2FA gate. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
    const p = await payload();
    if (!p) redirect("/?next=%2Fadmin");
    const email = String(p.email || "");
    if (!isPlatformAdmin(email)) redirect("/dashboard");
    const openTickets = supabaseConfigured() ? await db.count("support_tickets?status=neq.resolved").catch(() => 0) : 0;
    return (
        <PortalShell email={email} viewingAs={typeof p.viewingAs === "string" ? p.viewingAs : null} openTickets={openTickets}>
            {children}
        </PortalShell>
    );
}
