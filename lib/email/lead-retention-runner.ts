/**
 * Production wiring for lead storage by plan: plan lookup, owner email and platform mail.
 * Kept apart from lead-retention.ts so the rules can be tested without these modules.
 */
import { createAdminClient } from './supabase/admin';
import { getWorkspaceEntitlements } from './billing/quotas';
import { getAppBaseUrl } from './app-url';
import { sendMail } from '@/lib/platform/mailer';
import { runLeadCleanup, type LeadCleanupRunResult } from './lead-retention';
import { logger } from './logger';

export async function workspacePlanSlug(workspaceId: string): Promise<string> {
  const ent = await getWorkspaceEntitlements(workspaceId);
  return ent.effective_plan.slug;
}

export async function workspaceOwnerEmail(admin: any, workspaceId: string): Promise<string | null> {
  const { data: ws } = await admin.from('workspaces').select('owner_id').eq('id', workspaceId).maybeSingle();
  const ownerId = ws?.owner_id;
  if (!ownerId) return null;
  const { data } = await admin.auth.admin.getUserById(ownerId);
  const email = data?.user?.email;
  return email && email.includes('@') ? email : null;
}

export async function runScheduledLeadCleanup(
  admin: any = createAdminClient(),
  opts: { deadlineMs?: number } = {}
): Promise<LeadCleanupRunResult> {
  const res = await runLeadCleanup(admin, {
    deadlineMs: opts.deadlineMs,
    getPlanSlug: workspacePlanSlug,
    getOwnerEmail: (id) => workspaceOwnerEmail(admin, id),
    sendMail: (m) => sendMail({ purpose: 'alert', ...m }),
    leadsUrl: `${getAppBaseUrl()}/dashboard/email?tab=leads`,
  });
  if (res.scanned) {
    const removed = res.workspaces.reduce((s, w) => s + w.removed, 0);
    const notices = res.workspaces.filter((w) => w.noticeSent).length;
    if (removed || notices || res.errors.length) {
      logger.info({ service: 'lead_cleanup', action: 'run_finished', removed, notices, errors: res.errors.length });
    }
  }
  return res;
}
