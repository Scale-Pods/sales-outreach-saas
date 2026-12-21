"use client";

import { LifeBuoy } from "lucide-react";
import { Button } from "@/components/saas/ui";
import { openHelp } from "@/components/support/open-help";

/**
 * "Stuck? Ask ScalePods" at the bottom of a setup step: opens the support ticket with the setup and step
 * already filled in, so the customer only adds what went wrong. Never put keys or passwords in the text.
 */
export function ProviderHelp({ provider, step, category, message, label = "Ask ScalePods for help" }: { provider: string; step: string; category?: string; message?: string; label?: string }) {
    return (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-tint/10 pt-3">
            <p className="text-[12px] text-fg-3">Stuck on this step? We can follow it up with {provider} for you.</p>
            <Button
                size="sm"
                variant="ghost"
                icon={LifeBuoy}
                onClick={() =>
                    openHelp({
                        tab: "ticket",
                        subject: `${provider} setup: ${step}`,
                        category,
                        message: message ?? `Setup: ${provider}\nStep: ${step}\nWhat went wrong or what you need (please do not write passwords or API keys here):\n`,
                    })
                }
            >
                {label}
            </Button>
        </div>
    );
}
