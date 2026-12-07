import { AdminTicketWorkbench } from '@/components/email/admin/AdminTicketWorkbench';

export const dynamic = 'force-dynamic';

export default async function AdminTicketDetailPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  const { ticketId } = await params;
  return <AdminTicketWorkbench ticketId={ticketId} />;
}
