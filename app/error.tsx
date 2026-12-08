"use client";

import { useEffect } from "react";
import { AlertOctagon, Home, RotateCcw } from "lucide-react";
import { ErrorScreen } from "@/components/platform/error-screen";
import { reportClientError } from "@/lib/email/client-telemetry";

/** A public page crashed while rendering (dashboard pages have their own: app/dashboard/error.tsx). */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error("[page error]", error);
        reportClientError(error, { boundary: "app/error.tsx", errorCode: "APP_ERROR_BOUNDARY" });
    }, [error]);
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const chunk = /Loading chunk|ChunkLoadError|Failed to fetch dynamically imported module|is not a function/i.test(
        error.message || ""
    );
    return (
        <ErrorScreen
            code={offline ? undefined : "500"}
            tone={offline || chunk ? "amber" : "red"}
            icon={AlertOctagon}
            eyebrow={offline ? "You're offline" : chunk ? "App updated" : "Something went wrong"}
            title={offline ? "No internet connection" : chunk ? "A new version was deployed" : "This page hit an unexpected error"}
            message={
                offline
                    ? "Reconnect to the internet and press Try again."
                    : chunk
                    ? "The page bundle is out of date. Reload to pull the latest assets cleanly."
                    : "It's not something you did. Try again; if it keeps happening, copy the reference below and send it to support."
            }
            actions={[
                chunk
                    ? { label: "Reload page", onClick: () => window.location.reload(), primary: true, icon: RotateCcw }
                    : { label: "Try again", onClick: reset, primary: true, icon: RotateCcw },
                { label: "Go to homepage", href: "/", icon: Home },
            ]}
            reference={error.digest}
            details={error.message}
        />
    );
}
