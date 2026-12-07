import { AdminWorkspaceInspector } from '@/components/email/admin/AdminWorkspaceInspector';

export const dynamic = 'force-dynamic';

export default async function AdminWorkspaceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AdminWorkspaceInspector workspaceId={id} />;
}
