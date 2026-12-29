import type { ReactNode } from "react";
import DashboardShell from "./shell";

// built per request: each page load carries its own script code (proxy.ts)
export const dynamic = "force-dynamic";

export default function DashboardLayout({ children }: { children: ReactNode }) {
    return <DashboardShell>{children}</DashboardShell>;
}
