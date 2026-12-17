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
  customerViewMinutes,
  verifyCustomerViewToken,
} from '@/lib/email/admin/customer-view';

export const dynamic = 'force-dynamic';

/**
 * View as customer (read only).
 *  - POST { ticketId, reason, minutes? } opens a view session (30, 60, 120 or 240 minutes, default 60; the
 *    clock starts now, when the admin opens it) and returns { token, expiresAt, view }.
 *  - POST { token } refreshes the view while the session lasts.
 *  - POST { token, extendMinutes } extends a live session to that long from now (never past 8 hours after it
 *    was first opened) and returns a new token.
 * Every open, refresh and extension is written to the admin audit log. Nothing here writes customer data.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  let body: { ticketId?: unknown; reason?: unknown; token?: unknown; minutes?: unknown; extendMinutes?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const token = typeof body.token === 'string' && body.token ? body.token : null;
  const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim().slice(0, 80) || null : null;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null;
  const opening = !token;
  const extending = !opening && body.extendMinutes !== undefined && body.extendMinutes !== null;
  const action = opening
    ? 'admin.workspace.customer_view.open'
    : extending
      ? 'admin.workspace.customer_view.extend'
      : 'admin.workspace.customer_view.refresh';

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action,
      workspaceId: validId ? id : null,
      ticketId,
      reason: reason ?? (opening ? null : extending ? 'Extend customer view' : 'Refresh customer view'),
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
        session = createCustomerViewToken({
          adminUserId: admin.userId,
          workspaceId: id,
          ttlMs: customerViewMinutes(body.minutes) * 60_000,
        });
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
        if (extending) {
          const next = createCustomerViewToken({
            adminUserId: admin.userId,
            workspaceId: id,
            ttlMs: customerViewMinutes(body.extendMinutes) * 60_000,
            sessionId: check.sessionId,
            openedAtMs: check.openedAtMs,
          });
          if (Date.parse(next.expiresAt) <= check.expiresAtMs) {
            throw new AdminAuthError(
              409,
              'VIEW_AT_LIMIT',
              'This customer view cannot run longer (8 hours from when it was opened). Close it and open a new one.'
            );
          }
          session = next;
        } else {
          session = { sessionId: check.sessionId, expiresAt: check.expiresAt };
        }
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
          ...(opening ? { minutes: customerViewMinutes(body.minutes) } : {}),
          ...(extending ? { extended_minutes: customerViewMinutes(body.extendMinutes) } : {}),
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
