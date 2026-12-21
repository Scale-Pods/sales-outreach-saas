import type { NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';

export interface AuditLogInput {
  workspaceId: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  affectedCount?: number;
  request?: NextRequest | Request | null;
  metadata?: Record<string, unknown>;
}

export function extractRequestNetworkInfo(request?: NextRequest | Request | null): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  if (!request) return { ipAddress: null, userAgent: null };
  const headers = request.headers;
  // Platform-set headers first; the first x-forwarded-for entry is client-controlled.
  const ipAddress =
    headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
    headers.get('x-real-ip')?.trim() ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    null;
  const userAgent = headers.get('user-agent')?.slice(0, 256) || null;
  return { ipAddress, userAgent };
}

/**
 * Records an immutable security/activity audit log entry using the service_role client.
 * Never throws so audit logging never breaks primary user flows.
 */
export async function recordAuditLog(input: AuditLogInput): Promise<void> {
  try {
    const admin = createAdminClient();
    const { ipAddress, userAgent } = extractRequestNetworkInfo(input.request);

    await admin.from('audit_logs').insert({
      workspace_id: input.workspaceId,
      actor_user_id: input.actorUserId || null,
      actor_email: input.actorEmail || null,
      action: input.action,
      resource_type: input.resourceType || null,
      resource_id: input.resourceId || null,
      affected_count: typeof input.affectedCount === 'number' ? input.affectedCount : 1,
      ip_address: ipAddress,
      user_agent: userAgent,
      metadata: input.metadata || {},
    });
  } catch (err) {
    console.error('[audit-log] Failed to record audit log:', err);
  }
}
