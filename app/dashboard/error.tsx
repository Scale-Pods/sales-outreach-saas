"use client";

import { useEffect } from "react";
import { AlertOctagon, LayoutDashboard, LifeBuoy, RotateCcw } from "lucide-react";
import { ErrorScreen } from "@/components/platform/error-screen";
import { isStaleBuildError, reloadOnceForStaleBuild, reportClientError } from "@/lib/email/client-telemetry";

/**
 * A dashboard page crashed while rendering. Shown inside the dashboard shell, so the sidebar
 * keeps working and the user can move to another page without reloading.
 */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error("[dashboard error]", error);
        reportClientError(error, { boundary: "app/dashboard/error.tsx", errorCode: "DASHBOARD_ERROR_BOUNDARY" });
        reloadOnceForStaleBuild(error); // an old tab after a deploy: one fresh load fixes it
    }, [error]);
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const chunk = isStaleBuildError(error);
    return (
        <ErrorScreen
            fullScreen={false}
            tone={offline || chunk ? "amber" : "red"}
            icon={AlertOctagon}
            eyebrow={offline ? "You're offline" : chunk ? "New version available" : "This page couldn't load"}
            title={offline ? "No internet connection" : chunk ? "ScalePods was just updated" : "Something went wrong on this page"}
            message={
                offline
                    ? "Reconnect to the internet and press Try again. The rest of the dashboard is still available from the sidebar."
                    : chunk
                      ? "Reload to get the latest version. Nothing you saved is lost."
                      : "Your data is safe. Try again, or open another page from the sidebar. If it keeps happening, send the reference below to support."
            }
            actions={[
                chunk ? { label: "Reload", onClick: () => window.location.reload(), primary: true, icon: RotateCcw } : { label: "Try again", onClick: reset, primary: true, icon: RotateCcw },
                { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
                { label: "Contact support", href: "/dashboard/support#new-ticket", icon: LifeBuoy },
            ]}
            reference={error.digest}
            details={error.message}
        />
    );
}
