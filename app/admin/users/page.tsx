"use client";

import { confirmDialog } from "@/components/platform/dialogs";
import { useState } from "react";
import Link from "next/link";
import { LogOut, RefreshCw, Search, Users } from "lucide-react";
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

    const signOut = async (u: Overview["users"][number]) => {
        if (!(await confirmDialog({ title: `Sign out ${u.email}?`, description: "They are signed out on every device and can sign in again.", confirmLabel: "Sign out" }))) return;
        await runAction(`/api/admin/users/${u.id}`, {}, "Signed out", "POST");
    };
    const signOutEveryone = async (keepMe: boolean) => {
        const title = keepMe ? "Sign out everyone except this device?" : "Sign out everyone, including you?";
        if (!(await confirmDialog({ title, description: "Every customer and teammate has to sign in again.", confirmLabel: "Sign out everyone", danger: true }))) return;
        if (await runAction("/api/admin/sessions", { keep_me: keepMe }) && !keepMe) window.location.href = "/";
    };

    return (
        <div className="space-y-5">
            <PageHeader icon={Users} accent={ACCENT} eyebrow="Developer portal" title="Logins" description="Everyone who can sign in, with their workspaces and last sign-in." actions={
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>
                    <Button variant="secondary" icon={LogOut} title="Ends every session except the one on this device. Nothing is deleted." onClick={() => signOutEveryone(true)}>Sign out everyone else</Button>
                    <Button variant="secondary" icon={LogOut} title="Ends every session, yours too. Nothing is deleted." onClick={() => signOutEveryone(false)}>Sign out everyone</Button>
                </div>
            } />
            <div className="relative w-full sm:w-80">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                <Input className="!pl-8" value={q} placeholder="Search e-mail, name, workspace or id…" onChange={(e) => setQ(e.target.value)} />
            </div>
            <Table info={{
                Login: "An e-mail address that can sign in, with its user id.",
                Workspaces: "Accounts this person belongs to, and their role: owner, admin or member.",
                "Last sign-in": "When they last signed in with their password or Google. Staying signed in does not update it.",
            }} head={["Login", "Workspaces", "Created", "Last sign-in", ""]} empty="No login matches." resetKey={needle}>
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
                            u.email !== data.me.email ? (
                                <span key="x" className="flex gap-3 whitespace-nowrap">
                                    <LinkBtn title="Ends their sessions on every device. They can sign in again." onClick={() => signOut(u)}>Sign out</LinkBtn>
                                    <LinkBtn tone="red" title="Removes this login for good. The workspace and its data stay." onClick={() => remove(u)}>Delete login</LinkBtn>
                                </span>
                            ) : null,
                        ]}
                    />
                ))}
            </Table>
        </div>
    );
}
