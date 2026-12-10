import { WorkspaceDetail } from "@/components/admin/portal/workspace-detail";

export default async function AdminWorkspacePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
    const [{ id }, { tab }] = await Promise.all([params, searchParams]);
    return <WorkspaceDetail key={id} id={id} initialTab={tab} />;
}
