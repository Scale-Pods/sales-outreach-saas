import { PortalGate } from "@/components/admin/portal/gate";

export default function Layout({ children }: { children: React.ReactNode }) {
    return <PortalGate next="/admin/workspaces">{children}</PortalGate>;
}
