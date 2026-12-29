/**
 * Production wiring for lead storage by plan: plan lookup, owner email and platform mail.
 * Kept apart from lead-retention.ts so the rules can be tested without these modules.
 */
import { createAdminClient } from './supabase/admin';
import { getAppBaseUrl } from './app-url';
import { sendMail } from '@/lib/platform/mailer';
import { leadStorage, runLeadCleanup, type LeadCleanupRunResult, type LeadStorage } from './lead-retention';
import { logger } from './logger';

/** Reads billing for one workspace. Throws on any failed read, so nothing is removed on a guess. */
export async function workspaceLeadStorage(
  workspaceId: string,
  now: number = Date.now(),
  admin: any = createAdminClient()
): Promise<LeadStorage> {
  const [sub, invoice, override] = await Promise.all([
    admin
      .from('workspace_subscriptions')
      .select('plan_slug, subscription_status, current_period_end')
      .eq('workspace_id', workspaceId)
      .maybeSingle(),
    admin
      .from('workspace_invoices')
      .select('plan_slug, issued_at')
      .eq('workspace_id', workspaceId)
      .eq('status', 'paid')
      .order('issued_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .schema('ops')
      .from('admin_entitlement_overrides')
      .select('plan_tier, expires_at')
      .eq('workspace_id', workspaceId)
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const failed = sub.error || invoice.error || override.error;
  if (failed) throw new Error(`Could not read billing for lead storage: ${String(failed.message).slice(0, 160)}`);
  return leadStorage({ subscription: sub.data, lastInvoice: invoice.data, override: override.data }, now);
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
    getStorage: (id, now) => workspaceLeadStorage(id, now, admin),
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
