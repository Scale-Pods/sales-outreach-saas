"use client";

import { useState } from "react";
import Link from "next/link";
import { ClipboardList, RefreshCw } from "lucide-react";
import { Badge, Button, Checkbox, EmptyState, PageHeader, fmtDate } from "@/components/saas/ui";
import { ACCENT, Loading, Mono, Row, Table, useAdminData } from "@/components/admin/portal/kit";

/** audit_logs across the platform: what developers did inside client workspaces, and client security events. */
export default function AuditPage() {
    const [onlyAdmin, setOnlyAdmin] = useState(true);
    const { data, error, loading, reload } = useAdminData<{ rows: any[] }>(`/api/admin/audit${onlyAdmin ? "?admin=1" : ""}`);
    if (error) return <EmptyState icon={ClipboardList} title="Could not load the audit log" description={error} />;
    return (
        <div className="space-y-5">
            <PageHeader icon={ClipboardList} accent={ACCENT} eyebrow="Developer portal" title="Audit log" description="Every entry into a client workspace, revealed key and fix made from this portal is recorded here." actions={<Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>} />
            <Checkbox checked={onlyAdmin} onChange={setOnlyAdmin} label="Only developer actions" />
            {!data ? (
                <Loading />
            ) : (
                <Table head={["When", "Who", "Action", "Workspace", "Resource"]} empty="Nothing logged yet.">
                    {data.rows.map((a) => (
                        <Row
                            key={a.id}
                            cells={[
                                fmtDate(a.created_at, true),
                                a.actor_email ?? "—",
                                <Badge key="a" tone={String(a.action).startsWith("admin.") ? "violet" : "slate"}>{a.action}</Badge>,
                                <Link key="w" href={`/admin/workspaces/${a.workspace_id}?tab=activity`} className="text-[#F9A8D4] hover:underline">{a.workspace}</Link>,
                                <span key="r">{a.resource_type ?? ""} <Mono v={a.resource_id} /></span>,
                            ]}
                        />
                    ))}
                </Table>
            )}
        </div>
    );
}
