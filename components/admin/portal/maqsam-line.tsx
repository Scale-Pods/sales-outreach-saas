"use client";

import { useState } from "react";
import { PhoneCall } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, SecretInput, Select } from "@/components/saas/ui";
import { runAction } from "./kit";

const EMPTY = { phoneNumber: "", sipServer: "", sipPort: "5060", protocol: "udp", username: "", password: "" };
type Request = { at: string; ref: string; ticket: number; company: string; city: string; numberType: string; direction: string };

/**
 * Developer admin → workspace → Voice. A UAE client asks for a Maqsam number (trade licence KYC with Maqsam);
 * once Maqsam has issued the number and the SIP trunk, enter the details here. They are connected to the client's
 * Vapi account with the Vapi key the client already saved, so no Vapi login is needed.
 */
export function MaqsamLineCard({ id, request, connected, onChanged }: { id: string; request: Request | null; connected: boolean; onChanged: () => void }) {
    const [f, setF] = useState(EMPTY);
    const [busy, setBusy] = useState<string | null>(null);
    const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

    const run = async (key: string, body: Record<string, unknown>) => {
        setBusy(key);
        const ok = await runAction(`/api/admin/workspaces/${id}/actions`, body);
        setBusy(null);
        if (ok) {
            setF(EMPTY);
            onChanged();
        }
    };

    return (
        <Card title="Maqsam line (Gulf)" description="Connect the number Maqsam issued to this client's Vapi account." icon={PhoneCall} accent="#3B82F6">
            <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={connected ? "green" : request ? "amber" : "slate"} dot>
                        {connected ? "Connected" : request ? "Requested, not connected" : "No request yet"}
                    </Badge>
                    {request && (
                        <span className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
                            {request.ref} · {request.company} · {request.city} · {request.numberType} · {request.direction} · {new Date(request.at).toLocaleDateString()}
                        </span>
                    )}
                </div>
                {!connected && request && (
                    <Callout tone="blue">
                        Steps: 1) e-mail the client for a copy of their trade licence (the request names the country), 2) get the number and the SIP trunk to Vapi from Maqsam, 3) enter the details below. The licence and the SIP password are never stored in ScalePods tickets.
                    </Callout>
                )}
                {connected ? (
                    <Button size="sm" variant="ghost" loading={busy === "disconnect"} onClick={() => run("disconnect", { action: "disconnect_maqsam" })}>
                        Remove the line from their Vapi account
                    </Button>
                ) : (
                    <>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label="Maqsam number" required hint="With the country code">
                                <Input value={f.phoneNumber} onChange={set("phoneNumber")} placeholder="+97141234567" inputMode="tel" />
                            </Field>
                            <Field label="SIP server" required hint="Host name or IP">
                                <Input mono value={f.sipServer} onChange={set("sipServer")} />
                            </Field>
                            <Field label="SIP port">
                                <Input mono value={f.sipPort} onChange={set("sipPort")} inputMode="numeric" />
                            </Field>
                            <Field label="Protocol">
                                <Select value={f.protocol} onChange={set("protocol")} options={["udp", "tcp", "tls", "tls/srtp"]} aria-label="Protocol" />
                            </Field>
                            <Field label="SIP user name" hint="Blank if Maqsam allows by IP">
                                <Input mono value={f.username} onChange={set("username")} autoComplete="off" />
                            </Field>
                            <Field label="SIP password">
                                <SecretInput value={f.password} onChange={(v) => setF((p) => ({ ...p, password: v }))} />
                            </Field>
                        </div>
                        <Button variant="primary" loading={busy === "connect"} disabled={!f.phoneNumber.trim() || !f.sipServer.trim()} onClick={() => run("connect", { action: "connect_maqsam", maqsam: f })}>
                            Connect to the client&apos;s Vapi account
                        </Button>
                    </>
                )}
            </div>
        </Card>
    );
}
