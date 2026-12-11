"use client";

import { confirmDialog } from "@/components/platform/dialogs";
import { useState } from "react";
import Link from "next/link";
import { RefreshCw, Search, Users } from "lucide-react";
import { Button, EmptyState, Input, PageHeader, fmtDate } from "@/components/saas/ui";
import { ACCENT, LinkBtn, Loading, Mono, Row, Table, runAction, useAdminData } from "@/components/admin/portal/kit";
import type { Overview } from "@/components/admin/portal/types";

/** Every login on the platform and the workspaces it belongs to. */
export default function UsersPage() {
    const { data, error, loading, reload } = useAdminData<Overview>("/api/admin/overview");
    const [q, setQ] = useState("");
    if (error) return <EmptyState icon={Users} title="Could not load logins" description={error} />;
    if (!data) return <Loading />;
    const needle = q.trim().toLowerCase();
    const list = data.users.filter((u) => !needle || [u.email, u.id, u.name ?? "", ...u.workspaces.map((w) => w.name)].some((x) => x.toLowerCase().includes(needle)));
    const remove = async (u: Overview["users"][number]) => {
        if (!(await confirmDialog({ title: `Delete the login ${u.email}?`, description: "Their workspace stays (delete it from the workspace page if needed).", confirmLabel: "Delete login", danger: true }))) return;
        if (await runAction(`/api/admin/users/${u.id}`, {}, "Login deleted", "DELETE")) reload();
    };

    return (
        <div className="space-y-5">
            <PageHeader icon={Users} accent={ACCENT} eyebrow="Developer portal" title="Logins" description="Everyone who can sign in, with their workspaces and last sign-in." actions={<Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>} />
            <div className="relative w-full sm:w-80">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                <Input className="!pl-8" value={q} placeholder="Search e-mail, name, workspace or id…" onChange={(e) => setQ(e.target.value)} />
            </div>
            <Table head={["Login", "Workspaces", "Created", "Last sign-in", ""]} empty="No login matches." resetKey={needle}>
                {list.map((u) => (
                    <Row
                        key={u.id}
                        cells={[
                            <span key="e"><span className="font-medium text-fg">{u.email}</span>{u.name ? <span className="block text-[11.5px]">{u.name}</span> : null}<Mono v={u.id} /></span>,
                            u.workspaces.length ? (
                                <span key="w">
                                    {u.workspaces.map((w) => (
                                        <Link key={w.workspace_id} href={`/admin/workspaces/${w.workspace_id}`} className="mr-2 text-[12px] text-brand hover:underline">
                                            {w.name} ({w.role})
                                        </Link>
                                    ))}
                                </span>
                            ) : (
                                <span key="w" style={{ color: "var(--text-3)" }}>none</span>
                            ),
                            fmtDate(u.created_at),
                            u.last_sign_in_at ? fmtDate(u.last_sign_in_at, true) : "never",
                            u.email !== data.me.email ? <LinkBtn key="x" tone="red" onClick={() => remove(u)}>Delete login</LinkBtn> : null,
                        ]}
                    />
                ))}
            </Table>
        </div>
    );
}
