"use client";

import Link from "next/link";
import { Lock } from "lucide-react";

/** One line saying a feature needs a bigger plan, with the way to get it. */
export function PlanLock({ children }: { children: React.ReactNode }) {
    return (
        <div className="glass-inset flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3.5 py-2.5 text-[12.5px] text-fg-2">
            <Lock size={14} className="shrink-0 text-fg-3" />
            <span className="min-w-0 flex-1">{children}</span>
            <Link href="/dashboard/billing" className="font-semibold text-brand hover:underline">
                Upgrade
            </Link>
        </div>
    );
}
