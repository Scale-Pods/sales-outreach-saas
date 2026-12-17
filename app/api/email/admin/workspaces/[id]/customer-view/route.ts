import { NextRequest } from 'next/server';
import { readRange } from '@/lib/date-range';
import { buildDashboardOverview } from '@/lib/platform/dashboard-overview';
import { getWorkspaceEntitlements } from '@/lib/email/billing/quotas';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import {
  buildCustomerView,
  createCustomerViewToken,
  verifyCustomerViewToken,
} from '@/lib/email/admin/customer-view';

export const dynamic = 'force-dynamic';

/**
 * View as customer (read only). POST { ticketId, reason } opens a 30-minute view session and
 * returns { token, expiresAt, view }. POST { token } refreshes the view while the session lasts.
 * Every open and refresh is written to the admin audit log. Nothing here writes customer data.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  let body: { ticketId?: unknown; reason?: unknown; token?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const token = typeof body.token === 'string' && body.token ? body.token : null;
  const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim().slice(0, 80) || null : null;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null;
  const opening = !token;

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: opening ? 'admin.workspace.customer_view.open' : 'admin.workspace.customer_view.refresh',
      workspaceId: validId ? id : null,
      ticketId,
      reason: reason ?? (opening ? null : 'Refresh customer view'),
      req: request,
    },
    async (_opsDb, publicDb, admin) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      }

      let session: { token?: string; sessionId: string; expiresAt: string };
      if (opening) {
        if (!ticketId || !reason) {
          throw new AdminAuthError(400, 'TICKET_AND_REASON_REQUIRED', 'A ticket and a reason are needed to view a workspace as the customer.');
        }
        const { data: ws } = await publicDb.from('workspaces').select('id').eq('id', id).maybeSingle();
        if (!ws) throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');
        session = createCustomerViewToken({ adminUserId: admin.userId, workspaceId: id });
      } else {
        const check = verifyCustomerViewToken(token, { adminUserId: admin.userId, workspaceId: id });
        if (!check.ok) {
          const expired = check.code === 'EXPIRED';
          throw new AdminAuthError(
            403,
            expired ? 'VIEW_EXPIRED' : 'VIEW_INVALID',
            expired ? 'This customer view has ended. Open it again with a ticket and a reason.' : 'This customer view is not valid. Open it again.'
          );
        }
        session = { sessionId: check.sessionId, expiresAt: check.expiresAt };
      }

      const view = await buildCustomerView(publicDb, id, {
        // The customer's dashboard defaults to the last 7 days; use the same range.
        overview: (ws) => buildDashboardOverview(ws, readRange(new URLSearchParams())),
        entitlements: (ws) => getWorkspaceEntitlements(ws),
      });

      return {
        workspaceId: id,
        after: {
          view_session_id: session.sessionId,
          expires_at: session.expiresAt,
          sections_failed: view.checksFailed,
        },
        result: {
          ...(session.token ? { token: session.token } : {}),
          expiresAt: session.expiresAt,
          view,
        },
      };
    }
  );
}
