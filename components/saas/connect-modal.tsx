"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Loader2, Lock, Plug, Unplug } from "lucide-react";
import { Badge, Button, Callout, Field, Input, Modal, ProviderTile, SecretInput, Select, cx, toast, fmtDate } from "./ui";
import { useCredentials } from "@/lib/saas/integrations";
import type { Integration } from "@/lib/saas/integrations";

export function ConnectModal({ integration, open, onClose, onConnected }: { integration: Integration | null; open: boolean; onClose: () => void; onConnected?: (id: string) => void }) {
    const { records, connect, disconnect } = useCredentials();
    const [values, setValues] = useState<Record<string, string>>({});
    const [account, setAccount] = useState("");
    const [busy, setBusy] = useState(false);

    const existing = integration ? records[integration.id] : undefined;

    useEffect(() => {
        if (open && integration) {
            setValues(existing?.values ?? {});
            setAccount(existing?.account ?? "");
            setBusy(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, integration?.id]);

    if (!integration) return null;
    const I = integration;
    // a secret already saved in Vault counts as filled (blank = keep the saved value)
    const missing = I.auth === "apikey" ? I.fields.filter((f) => f.required && !values[f.key]?.trim() && !existing?.masked?.[f.key]) : !account.trim() ? [1] : [];

    const submit = () => {
        if (missing.length) {
            toast("Fill in the required fields", { tone: "error" });
            return;
        }
        setBusy(true);
        connect(I.id, values, I.auth === "oauth" ? account.trim() : undefined)
            .then(() => {
                toast(`${I.name} connected`, { description: "Saved encrypted in your workspace." });
                onConnected?.(I.id);
                onClose();
            })
            .catch((e: Error) => toast(`Could not save ${I.name}`, { description: e.message, tone: "error" }))
            .finally(() => setBusy(false));
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            width={520}
            title={
                <span className="flex items-center gap-3">
                    <ProviderTile icon={I.icon} color={I.color} size={36} />
                    <span>
                        {existing ? "Manage" : "Connect"} {I.name}
                    </span>
                </span>
            }
            description={I.description}
            footer={
                <>
                    {existing && (
                        <Button
                            variant="danger"
                            icon={Unplug}
                            className="mr-auto"
                            onClick={() => {
                                disconnect(I.id)
                                    .then(() => {
                                        toast(`${I.name} disconnected`, { tone: "info" });
                                        onClose();
                                    })
                                    .catch((e: Error) => toast("Could not disconnect", { description: e.message, tone: "error" }));
                            }}
                        >
                            Disconnect
                        </Button>
                    )}
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" icon={existing ? Check : Plug} loading={busy} onClick={submit}>
                        {I.auth === "oauth" ? (existing ? "Re-authorize" : `Continue with ${I.name}`) : existing ? "Update" : "Connect"}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                {existing && (
                    <div className="glass-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
                        <div className="min-w-0">
                            <p className="text-[12.5px] font-semibold text-fg">{existing.account || "Connected"}</p>
                            <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>Since {fmtDate(existing.connectedAt, true)}</p>
                        </div>
                        <Badge tone="green" dot>Connected</Badge>
                    </div>
                )}

                {I.auth === "oauth" ? (
                    <>
                        <Field label="Account to connect" hint={`You'll be redirected to ${I.name} to grant access. We request only the scopes needed to send, read replies and sync.`}>
                            <Input value={account} placeholder="you@company.com" onChange={(e) => setAccount(e.target.value)} />
                        </Field>
                        <div className="glass-inset rounded-xl p-3.5">
                            <p className="sp-eyebrow mb-2">Permissions requested</p>
                            <ul className="space-y-1.5">
                                {["Send messages on your behalf", "Read replies to detect intent", "Access basic profile"].map((p) => (
                                    <li key={p} className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                                        <Check size={13} style={{ color: "#10B981" }} /> {p}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </>
                ) : (
                    <div className="grid gap-4">
                        {I.fields.map((f) => (
                            <Field key={f.key} label={f.label} required={f.required} hint={f.hint}>
                                {f.type === "secret" ? (
                                    <SecretInput value={values[f.key] ?? ""} placeholder={existing?.masked?.[f.key] ? `Saved: ${existing.masked[f.key]} (leave blank to keep)` : f.placeholder ?? ""} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
                                ) : f.type === "select" ? (
                                    <Select value={values[f.key] ?? f.options?.[0]} options={f.options ?? []} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />
                                ) : (
                                    <Input mono={f.type === "url"} value={values[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />
                                )}
                            </Field>
                        ))}
                    </div>
                )}

                <div className={cx("flex items-center gap-2 text-[11.5px]")} style={{ color: "var(--text-3)" }}>
                    <Lock size={12} /> Secrets are masked after saving and only used to call {I.name} on your behalf.
                </div>
                {I.docsUrl && (
                    <a href={I.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: "rgb(var(--brand))" }}>
                        Where do I find these? <ArrowUpRight size={12} />
                    </a>
                )}
                {busy && (
                    <Callout tone="blue" icon={Loader2}>
                        Verifying credentials with {I.name}…
                    </Callout>
                )}
            </div>
        </Modal>
    );
}
