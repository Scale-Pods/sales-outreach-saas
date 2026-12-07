"use client";

import { useEffect, useState } from "react";
import { Check, Download, Loader2, Search } from "lucide-react";
import { Badge, Button, Callout, Field, Input, Modal, ProviderTile, SecretInput, cx, toast } from "@/components/saas/ui";
import { getIntegration, useCredentials } from "@/lib/saas/integrations";
import { newAgent } from "@/lib/voice/agents/templates";
import type { VoiceAgent, VoiceSource } from "@/lib/voice/agents/templates";

type Remote = { id: string; name: string; voice?: string; model?: string; firstMessage?: string; systemPrompt?: string };
const PLATFORMS: { id: Exclude<VoiceSource, "scalepods">; name: string; note: string }[] = [
    { id: "vapi", name: "Vapi", note: "Lists your assistants automatically." },
    { id: "sarvam", name: "Sarvam AI", note: "Enter the agent ID from your Sarvam dashboard." },
    { id: "dialnexa", name: "DialNexa", note: "Enter the agent ID from your DialNexa workspace." },
];

export function ImportAgentModal({ open, onClose, onImport }: { open: boolean; onClose: () => void; onImport: (a: VoiceAgent[]) => void }) {
    const { records, connect } = useCredentials();
    const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]["id"]>("vapi");
    const [apiKey, setApiKey] = useState("");
    const [loading, setLoading] = useState(false);
    const [remote, setRemote] = useState<Remote[] | null>(null);
    const [manual, setManual] = useState(false);
    const [manualId, setManualId] = useState("");
    const [manualName, setManualName] = useState("");
    const [picked, setPicked] = useState<string[]>([]);

    useEffect(() => {
        if (!open) return;
        setRemote(null);
        setPicked([]);
        setManual(false);
        setManualId("");
        setManualName("");
    }, [open, platform]);
    useEffect(() => setApiKey(records[platform]?.values.apiKey ?? ""), [platform, records]);

    const integ = getIntegration(platform)!;

    const fetchAgents = async () => {
        if (apiKey.trim().length < 8) return toast("Enter a valid API key", { tone: "error" });
        setLoading(true);
        try {
            const res = await fetch("/api/voice/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: platform, apiKey: apiKey.trim() }) });
            const data = await res.json();
            if (!res.ok) {
                toast(data.error ?? "Import failed", { tone: "error" });
                return;
            }
            connect(platform, { ...(records[platform]?.values ?? {}), apiKey: apiKey.trim() });
            if (data.manual) setManual(true);
            else setRemote(data.agents);
        } catch {
            toast("Import failed", { tone: "error" });
        } finally {
            setLoading(false);
        }
    };

    const doImport = () => {
        let agents: VoiceAgent[] = [];
        if (manual) {
            if (!manualId.trim()) return toast("Enter the agent ID", { tone: "error" });
            agents = [newAgent({ name: manualName.trim() || `${integ.name} agent`, source: platform, externalId: manualId.trim(), status: "live", useCase: "Imported" })];
        } else if (remote) {
            agents = remote
                .filter((r) => picked.includes(r.id))
                .map((r) => newAgent({ name: r.name, source: platform, externalId: r.id, status: "live", useCase: "Imported", firstMessage: r.firstMessage ?? "", systemPrompt: r.systemPrompt ?? "" }));
        }
        if (!agents.length) return toast("Select at least one agent", { tone: "error" });
        onImport(agents);
        toast(`${agents.length} agent${agents.length > 1 ? "s" : ""} imported`, { description: `From ${integ.name}` });
        onClose();
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            width={600}
            title="Import an existing voice agent"
            description="Keep building on the platform you already use — ScalePods adds phone numbers, analytics, sentiment and CRM sync on top."
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" icon={Download} disabled={!manual && !picked.length} onClick={doImport}>
                        Import {picked.length > 1 ? `${picked.length} agents` : "agent"}
                    </Button>
                </>
            }
        >
            <div className="space-y-5">
                <div className="grid grid-cols-3 gap-2">
                    {PLATFORMS.map((p) => {
                        const i = getIntegration(p.id)!;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => setPlatform(p.id)}
                                className={cx("glass-inset flex flex-col items-center gap-2 rounded-xl px-2 py-3.5 text-center transition-colors")}
                                style={platform === p.id ? { borderColor: `${i.color}AA`, background: `${i.color}17` } : undefined}
                            >
                                <ProviderTile icon={i.icon} color={i.color} size={32} />
                                <span className="text-[12.5px] font-semibold text-white">{p.name}</span>
                                {records[p.id] && <Badge tone="green">Connected</Badge>}
                            </button>
                        );
                    })}
                </div>

                <Field label={`${integ.name} API key`} hint={PLATFORMS.find((p) => p.id === platform)?.note}>
                    <div className="flex gap-2">
                        <div className="min-w-0 flex-1">
                            <SecretInput value={apiKey} onChange={setApiKey} placeholder="Paste your private API key" />
                        </div>
                        <Button variant="secondary" icon={loading ? Loader2 : Search} loading={loading} onClick={fetchAgents}>
                            {platform === "vapi" ? "Fetch agents" : "Verify"}
                        </Button>
                    </div>
                </Field>

                {manual && (
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Agent ID" required>
                            <Input mono value={manualId} onChange={(e) => setManualId(e.target.value)} />
                        </Field>
                        <Field label="Display name">
                            <Input value={manualName} placeholder={`${integ.name} agent`} onChange={(e) => setManualName(e.target.value)} />
                        </Field>
                    </div>
                )}

                {remote && remote.length === 0 && <Callout tone="amber">No assistants found on this {integ.name} account.</Callout>}

                {remote && remote.length > 0 && (
                    <div className="glass-inset sp-scroll max-h-72 overflow-y-auto rounded-xl">
                        {remote.map((r, i) => {
                            const on = picked.includes(r.id);
                            return (
                                <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => setPicked((p) => (on ? p.filter((x) => x !== r.id) : [...p, r.id]))}
                                    className={cx("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.04]", i > 0 && "border-t")}
                                    style={{ borderColor: "var(--line)" }}
                                >
                                    <span
                                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                                        style={{ background: on ? "#6366F1" : "transparent", border: `1px solid ${on ? "#6366F1" : "rgba(255,255,255,0.2)"}` }}
                                    >
                                        {on && <Check size={12} color="#fff" />}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] font-semibold text-white">{r.name}</p>
                                        <p className="truncate font-mono text-[11px]" style={{ color: "var(--text-3)" }}>
                                            {[r.model, r.voice].filter(Boolean).join(" · ") || r.id}
                                        </p>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>
        </Modal>
    );
}
