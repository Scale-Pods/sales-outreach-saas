"use client";

import { useEffect } from "react";
import { reloadOnceForStaleBuild, reportClientError } from "@/lib/email/client-telemetry";

/**
 * Last resort: the root layout itself failed, so no app styles or components can be trusted here.
 * Plain HTML with inline styles only.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error("[global error]", error);
        reportClientError(error, { boundary: "app/global-error.tsx", errorCode: "GLOBAL_ERROR_BOUNDARY" });
        reloadOnceForStaleBuild(error); // an old tab after a deploy: one fresh load fixes it
    }, [error]);
    const btn = { padding: "10px 18px", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: "pointer", textDecoration: "none", display: "inline-block" } as const;
    return (
        <html lang="en">
            <body style={{ margin: 0, minHeight: "100vh", background: "#06070B", color: "#E5E7EB", fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
                <div style={{ maxWidth: 520, width: "100%", background: "#10131A", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 20, padding: 32 }}>
                    <p style={{ margin: 0, fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: 700, color: "#F87171" }}>ScalePods is having trouble</p>
                    <h1 style={{ margin: "8px 0 0", fontSize: 24, color: "#fff" }}>We couldn't load the app</h1>
                    <p style={{ marginTop: 12, fontSize: 14, lineHeight: 1.6, color: "rgba(235,238,245,0.7)" }}>
                        This is usually temporary. Try again in a moment. If it keeps happening, email support@scalepods.co{error.digest ? ` with the reference ${error.digest}` : ""}.
                    </p>
                    <div style={{ marginTop: 24, display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button type="button" onClick={reset} style={{ ...btn, background: "#1D5BD6", color: "#fff", border: "none" }}>
                            Try again
                        </button>
                        <a href="/" style={{ ...btn, background: "rgba(255,255,255,0.06)", color: "#fff", border: "1px solid rgba(255,255,255,0.12)" }}>
                            Go to homepage
                        </a>
                    </div>
                </div>
            </body>
        </html>
    );
}
