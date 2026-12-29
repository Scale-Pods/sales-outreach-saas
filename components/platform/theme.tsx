"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ThemeProvider, useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";

/** Light, dark or follow the device. The choice is only a display preference. */
export function AppThemeProvider({ children }: { children: ReactNode }) {
    return (
        // the library's own inline script is switched off; public/theme-init.js does that job
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange scriptProps={{ type: "text/plain" }}>
            {children}
        </ThemeProvider>
    );
}

const OPTIONS = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "System", icon: Monitor },
] as const;

/** Segmented control. `compact` shows one button that cycles through the three modes. */
export function ThemeToggle({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
    const { theme, setTheme } = useTheme();
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    const current = mounted ? theme ?? "system" : "system";

    if (compact) {
        const index = OPTIONS.findIndex((o) => o.value === current);
        const next = OPTIONS[(index + 1) % OPTIONS.length];
        const Icon = OPTIONS[index < 0 ? 2 : index].icon;
        return (
            <button
                type="button"
                onClick={() => setTheme(next.value)}
                title={`Theme: ${current}. Switch to ${next.label.toLowerCase()}`}
                aria-label={`Switch to ${next.label.toLowerCase()} theme`}
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-tint/10 bg-surface/60 text-fg-2 transition-colors hover:bg-tint/[0.06] hover:text-fg ${className}`}
            >
                <Icon size={15} />
            </button>
        );
    }

    return (
        <div role="radiogroup" aria-label="Theme" className={`inline-flex items-center gap-0.5 rounded-md border border-tint/10 bg-tint/[0.03] p-0.5 ${className}`}>
            {OPTIONS.map((o) => (
                <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={current === o.value}
                    aria-label={o.label}
                    title={o.label}
                    onClick={() => setTheme(o.value)}
                    className={`flex h-7 w-8 items-center justify-center rounded transition-colors ${current === o.value ? "bg-surface text-fg shadow-sm" : "text-fg-3 hover:text-fg"}`}
                >
                    <o.icon size={14} />
                </button>
            ))}
        </div>
    );
}
