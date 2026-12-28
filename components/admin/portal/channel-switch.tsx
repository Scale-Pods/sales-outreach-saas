import Link from "next/link";
import { Mail, MessageCircle } from "lucide-react";

/** Email or WhatsApp, at the top of the portal's health pages. */
export function ChannelSwitch({ active }: { active: "email" | "whatsapp" }) {
    const items = [
        { id: "email", href: "/admin/email", label: "Email", icon: Mail },
        { id: "whatsapp", href: "/admin/whatsapp", label: "WhatsApp", icon: MessageCircle },
    ] as const;
    return (
        <nav aria-label="Channel" className="inline-flex items-center gap-1 rounded-lg border border-tint/[0.08] bg-surface-2 p-1">
            {items.map((i) => (
                <Link
                    key={i.id}
                    href={i.href}
                    aria-current={active === i.id ? "page" : undefined}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        active === i.id ? "bg-brand-solid text-white" : "text-fg-3 hover:text-fg"
                    }`}
                >
                    <i.icon className="h-3.5 w-3.5" />
                    {i.label}
                </Link>
            ))}
        </nav>
    );
}
