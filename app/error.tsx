"use client";

import { useEffect } from "react";
import { AlertOctagon, Home, RotateCcw } from "lucide-react";
import { ErrorScreen } from "@/components/platform/error-screen";

/** A public page crashed while rendering (dashboard pages have their own: app/dashboard/error.tsx). */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error("[page error]", error);
    }, [error]);
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    return (
        <ErrorScreen
            code={offline ? undefined : "500"}
            tone={offline ? "amber" : "red"}
            icon={AlertOctagon}
            eyebrow={offline ? "You're offline" : "Something went wrong"}
            title={offline ? "No internet connection" : "This page hit an unexpected error"}
            message={
                offline
                    ? "Reconnect to the internet and press Try again."
                    : "It's not something you did. Try again; if it keeps happening, copy the reference below and send it to support."
            }
            actions={[
                { label: "Try again", onClick: reset, primary: true, icon: RotateCcw },
                { label: "Go to homepage", href: "/", icon: Home },
            ]}
            reference={error.digest}
            details={error.message}
        />
    );
}
