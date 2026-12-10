import { createAdminClient } from '@/lib/email/supabase/admin';

const SENSITIVE_KEY_RE = /(password|token|secret|api_?key|authorization|cookie|private_?key|credentials)/i;

export function sanitizeAuditDetails(value: unknown, depth = 0): any {
  if (depth > 5) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeAuditDetails(item, depth + 1));
  }

  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      continue;
    }
    out[key] = sanitizeAuditDetails(val, depth + 1);
  }
  return out;
}

export function extractClientIp(request?: Request | null): string | null {
  if (!request) return null;
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 100);
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp ? realIp.slice(0, 100) : null;
}

export function escapeCsvCell(raw: unknown): string {
  let str = raw === null || raw === undefined ? '' : String(raw);
  // Neutralize CSV/Excel formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface WorkspaceAuditLogRow {
  id: string;
  workspace_id: string;
  actor_user_id?: string | null;
  user_name?: string | null;
  activity_type: string;
  ip_address?: string | null;
  campaign_id?: string | null;
  list_id?: string | null;
  webhook_id?: string | null;
  api_key_id?: string | null;
  details: Record<string, any>;
  affected_count?: number | null;
  created_at: string;
}

export function formatAuditLogsCsv(rows: WorkspaceAuditLogRow[]): string {
  const headers = [
    'TIMESTAMP',
    'ACTIVITY TYPE',
    'IP ADDRESS',
    'CAMPAIGN ID',
    'LIST ID',
    'WEBHOOK ID',
    'API KEY ID',
    'DETAILS',
    'USER NAME',
    'AFFECTED COUNT',
  ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        escapeCsvCell(r.created_at),
        escapeCsvCell(r.activity_type),
        escapeCsvCell(r.ip_address || ''),
        escapeCsvCell(r.campaign_id || ''),
        escapeCsvCell(r.list_id || ''),
        escapeCsvCell(r.webhook_id || ''),
        escapeCsvCell(r.api_key_id || ''),
        escapeCsvCell(JSON.stringify(sanitizeAuditDetails(r.details || {}))),
        escapeCsvCell(r.user_name || ''),
        escapeCsvCell(r.affected_count ?? ''),
      ].join(',')
    );
  }

  return lines.join('\r\n');
}

export interface RecordWorkspaceAuditParams {
  workspaceId: string;
  actorUserId?: string | null;
  userName?: string | null;
  activityType: string;
  request?: Request | null;
  ipAddress?: string | null;
  campaignId?: string | null;
  listId?: string | null;
  webhookId?: string | null;
  apiKeyId?: string | null;
  details?: Record<string, unknown>;
  affectedCount?: number | null;
}

/**
 * Non-blocking customer-facing workspace audit logger.
 * Gracefully no-ops if migration 045 is not yet applied.
 */
export async function recordWorkspaceAuditLog(params: RecordWorkspaceAuditParams): Promise<void> {
  try {
    const adminDb = createAdminClient();
    const sanitized = sanitizeAuditDetails(params.details || {}) || {};
    const ip = params.ipAddress ?? extractClientIp(params.request);

    await adminDb.from('workspace_audit_logs').insert({
      workspace_id: params.workspaceId,
      actor_user_id: params.actorUserId || null,
      user_name: params.userName || null,
      activity_type: params.activityType,
      ip_address: ip,
      campaign_id: params.campaignId || null,
      list_id: params.listId || null,
      webhook_id: params.webhookId || null,
      api_key_id: params.apiKeyId || null,
      details: sanitized,
      affected_count: typeof params.affectedCount === 'number' ? params.affectedCount : null,
    });
  } catch {
    // Non-blocking: never fail caller if migration 045 is not yet applied
  }
}
