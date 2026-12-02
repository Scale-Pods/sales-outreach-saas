"use client";

import React, { useEffect, useState } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import Image from "next/image";

interface SalesOSLoaderProps {
    /** Cover the whole viewport (default). Set false to overlay only the
     *  nearest positioned ancestor — used for in-panel table loads. */
    fullScreen?: boolean;
}

/** The AVIF wordmark is a wide band inside a square canvas. Cropping it with
 *  object-fit: cover + a 46.7% vertical anchor keeps the white type crisp. */
const wordmarkStyle: React.CSSProperties = {
    objectFit: "cover",
    objectPosition: "50% 46.7%",
};

export const SalesOSLoader = ({ fullScreen = true }: SalesOSLoaderProps) => {
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    return (
        <div
            role="status"
            aria-label="Loading ScalePods Sales OS"
            style={{
                position: fullScreen ? "fixed" : "absolute",
                inset: 0,
                zIndex: fullScreen ? 999 : 50,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                background: "var(--loader-scrim, rgba(8,10,14,0.92))",
                backdropFilter: "blur(10px)",
                WebkitBackdropFilter: "blur(10px)",
                borderRadius: fullScreen ? 0 : "inherit",
                opacity: mounted ? 1 : 0,
                transition: "opacity 300ms ease",
            }}
        >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                {/* Spinner ring with the compact ScalePods mark in the centre */}
                <div
                    style={{
                        position: "relative",
                        width: 76,
                        height: 76,
                        marginBottom: 18,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                    }}
                >
                    <div
                        style={{
                            position: "absolute",
                            inset: 0,
                            borderRadius: "50%",
                            background: "rgba(0,102,255,0.20)",
                            filter: "blur(16px)",
                        }}
                        className="animate-pulse"
                    />
                    <div
                        style={{
                            position: "absolute",
                            inset: 0,
                            borderRadius: "50%",
                            border: "2px solid rgba(255,255,255,0.08)",
                        }}
                    />
                    <div
                        style={{
                            position: "absolute",
                            inset: 0,
                            borderRadius: "50%",
                            border: "2px solid transparent",
                            borderTopColor: "#0066FF",
                        }}
                        className="animate-spin"
                    />
                    <div
                        style={{
                            position: "absolute",
                            inset: 8,
                            borderRadius: "50%",
                            border: "1.5px solid rgba(255,255,255,0.06)",
                        }}
                    />
                    <div
                        style={{
                            position: "absolute",
                            inset: 8,
                            borderRadius: "50%",
                            border: "1.5px solid transparent",
                            borderBottomColor: "#00C48C",
                        }}
                        className="animate-[spin_1.5s_linear_infinite_reverse]"
                    />

                    <div style={{ position: "relative", zIndex: 10 }}><LogoMark size={34} /></div>
                </div>

                <Logo size={40} />

                <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 14, opacity: 0.75 }}>
                    <div style={{ width: 5, height: 5, borderRadius: "50%", background: "#0066FF" }} className="animate-bounce" />
                    <div style={{ width: 5, height: 5, borderRadius: "50%", background: "#0066FF", animationDelay: "150ms" }} className="animate-bounce" />
                    <div style={{ width: 5, height: 5, borderRadius: "50%", background: "#00C48C", animationDelay: "300ms" }} className="animate-bounce" />
                </div>
            </div>
        </div>
    );
};

export default SalesOSLoader;
