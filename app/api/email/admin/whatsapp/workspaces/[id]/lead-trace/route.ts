import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { mayContact } from '@/lib/outreach/contact';
import { clientStore } from '@/lib/outreach/store';
import { normalizeTracePhone, traceWhatsAppLead } from '@/lib/whatsapp/admin/lead-trace';

export const dynamic = 'force-dynamic';

/**
 * Read-only: why one lead did or didn't get its WhatsApp message. POST so the number stays out of URLs
 * and access logs; the audit row keeps only its last four digits.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  let body: { email?: unknown; ticketId?: unknown; reason?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  // the shared trace screen sends what was typed as "email"
  const phone = normalizeTracePhone(body.email);
  const ticketId = typeof body.ticketId === 'string' && body.ticketId.trim() ? body.ticketId.trim().slice(0, 80) : null;
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 300) : 'Support lead trace';

  return withAdminAction(
    { perm: 'workspace.inspect', action: 'admin.whatsapp.lead_trace', workspaceId: validWs ? id : null, ticketId, reason, req: request },
    async (opsDb, publicDb) => {
      if (!validWs) throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      if (!phone) throw new AdminAuthError(400, 'INVALID_PHONE', 'Enter the lead phone number with its country code');
      const { data: ws } = await publicDb.from('workspaces').select('id').eq('id', id).maybeSingle();
      if (!ws) throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');

      const store = clientStore(publicDb);
      const trace = await traceWhatsAppLead(publicDb as any, opsDb as any, id, phone, {
        mayMessage: ({ leadId, campaign, enrolledAt }) =>
          mayContact(store, {
            workspaceId: id,
            channel: 'whatsapp',
            leadId,
            phone,
            enrolledAt,
            stopOnReply: campaign.stop_on_reply,
            outreachId: campaign.outreach_id,
            timezone: campaign.timezone,
          }),
      });
      return {
        workspaceId: id,
        after: { phone_last4: phone.slice(-4), leadFound: trace.leadFound, states: trace.enrollments.map((e) => e.state) },
        result: { trace: trace as unknown as Record<string, unknown> },
      };
    }
  );
}
