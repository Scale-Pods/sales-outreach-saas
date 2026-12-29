"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, CheckCircle2, KeyRound, Plug, Search, Settings2 } from "lucide-react";
import { Badge, Button, Input, Page, PageHeader, ProviderTile, StatCard, Tabs, cx } from "@/components/saas/ui";
import { ConnectModal } from "@/components/saas/connect-modal";
import { CATEGORY_META, INTEGRATIONS as ALL_INTEGRATIONS, useCredentials } from "@/lib/saas/integrations";
import type { Integration, IntegrationCategory } from "@/lib/saas/integrations";
import { CHANNEL_META } from "@/lib/saas/channels";
import { useVoiceProfile } from "@/lib/voice/use-profile";
import { STACKS, type VoiceStack } from "@/lib/voice/stack";

type Filter = "all" | "connected" | IntegrationCategory;

/** Only the providers this workspace's calling setup uses (keys are saved encrypted in Supabase Vault). */
const PROVIDERS: Record<VoiceStack, string[]> = { twilio_vapi: ["vapi", "twilio"], maqsam_vapi: ["vapi", "maqsam"], dialnexa: ["dialnexa"] };

export default function CredentialsPage() {
    const { records } = useCredentials();
    const [filter, setFilter] = useState<Filter>("all");
    const [query, setQuery] = useState("");
    const [active, setActive] = useState<Integration | null>(null);
    const { stack } = useVoiceProfile();
    const setup = STACKS[stack];
    const INTEGRATIONS = useMemo(() => ALL_INTEGRATIONS.filter((i) => PROVIDERS[stack].includes(i.id)), [stack]);

    const connectedCount = INTEGRATIONS.filter((i) => records[i.id]?.status === "connected").length;
    const byCat = (c: IntegrationCategory) => INTEGRATIONS.filter((i) => i.category === c && records[i.id]).length;

    const visible = useMemo(() => {
        const q = query.trim().toLowerCase();
        return INTEGRATIONS.filter((i) => {
            if (filter === "connected" && !records[i.id]) return false;
            if (filter !== "all" && filter !== "connected" && i.category !== filter) return false;
            if (q && !`${i.name} ${i.description}`.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [filter, query, records, INTEGRATIONS]);

    const grouped = (Object.keys(CATEGORY_META) as IntegrationCategory[])
        .map((c) => ({ cat: c, items: visible.filter((i) => i.category === c) }))
        .filter((g) => g.items.length);

    return (
        <Page>
            <PageHeader
                icon={KeyRound}
                accent="#6366F1"
                eyebrow="Workspace"
                title="Credentials & integrations"
                description={`Your ${stack === "dialnexa" ? "Dialnexa connection" : `${setup.voice} and ${setup.telephony} connections`}. Keys are stored encrypted for this workspace only; the app only ever shows a masked version.`}
                actions={
                    <>
                        <Button href="/dashboard/voice/setup#setup" variant="primary" size="sm" icon={Settings2}>
                            Agent studio
                        </Button>
                    </>
                }
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <StatCard label="Connected" value={connectedCount} hint={`of ${INTEGRATIONS.length} available`} icon={CheckCircle2} accent="#10B981" />
                <StatCard label={`Voice AI (${setup.voice})`} value={byCat("voice") ? "Connected" : "Not connected"} hint="Runs your AI agents" icon={Plug} accent={CHANNEL_META.voice.color} />
                <StatCard label={`Telephony (${setup.telephony})`} value={byCat(stack === "dialnexa" ? "voice" : "telephony") ? "Connected" : "Not connected"} hint="Your phone numbers" icon={Plug} accent="#F22F46" />
            </div>

            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <Tabs
                    value={filter}
                    onChange={setFilter}
                    tabs={[
                        { value: "all", label: "All" },
                        { value: "connected", label: "Connected", badge: connectedCount ? <span className="rounded-full bg-emerald-500/20 px-1.5 text-[10px] font-bold text-success">{connectedCount}</span> : undefined },
                        { value: "voice", label: "Voice AI" },
                        { value: "telephony", label: "Telephony" },
                    ]}
                />
                <div className="relative w-full lg:w-72">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                    <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search integrations" style={{ paddingLeft: 34 }} />
                </div>
            </div>

            {grouped.length === 0 ? (
                <div className="glass rounded-2xl px-6 py-14 text-center text-[13px]" style={{ color: "var(--text-3)" }}>
                    No integrations match your filters.
                </div>
            ) : (
                grouped.map(({ cat, items }) => (
                    <section key={cat} className="space-y-3">
                        <div>
                            <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-fg">{CATEGORY_META[cat].label}</h2>
                            <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--text-3)" }}>{CATEGORY_META[cat].description}</p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            {items.map((i) => {
                                const rec = records[i.id];
                                return (
                                    <div key={i.id} className="glass glass-hover flex flex-col rounded-2xl p-4">
                                        <div className="mb-4 flex items-start gap-3">
                                            <ProviderTile icon={i.icon} color={i.color} />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <p className="truncate text-[14px] font-semibold text-fg">{i.name}</p>
                                                    {i.popular && !rec && <Badge tone="violet">Popular</Badge>}
                                                </div>
                                                <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{i.description}</p>
                                            </div>
                                        </div>
                                        <div className={cx("mt-auto flex items-center justify-between gap-2 border-t pt-3.5")} style={{ borderColor: "var(--line)" }}>
                                            {rec ? (
                                                <div className="flex min-w-0 items-center gap-2">
                                                    <Badge tone="green" dot>Connected</Badge>
                                                    {rec.account && <span className="truncate text-[11.5px]" style={{ color: "var(--text-3)" }}>{rec.account}</span>}
                                                </div>
                                            ) : (
                                                <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{i.auth === "oauth" ? "OAuth" : "API key"}</span>
                                            )}
                                            <Button size="sm" variant={rec ? "secondary" : "primary"} iconRight={rec ? undefined : ArrowUpRight} onClick={() => setActive(i)}>
                                                {rec ? "Manage" : "Connect"}
                                            </Button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                ))
            )}

            <ConnectModal integration={active} open={!!active} onClose={() => setActive(null)} />
        </Page>
    );
}
