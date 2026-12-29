/**
 * Unusual-activity alerts, by e-mail:
 *  - a workspace spending credits much faster than usual (owner and ScalePods);
 *  - several billing webhooks with a wrong signature, as a forger or a wrong secret would cause (ScalePods);
 *  - someone joining a workspace, a role change or a new owner (owner).
 * Never throws: an alert must not break the thing it watches.
 */
import { createAdminClient } from '@/lib/email/supabase/admin';
import { acquireWorkerLock } from '@/lib/email/worker-lock';
import { sendMail } from '@/lib/platform/mailer';
import { EMAIL_ERROR_EMAILS } from '@/lib/platform/recipients';

type Admin = ReturnType<typeof createAdminClient>;

const HOUR = 3_600_000;
const FORGED_WEBHOOKS_PER_HOUR = 5;

/** Credits in one hour that are worth an e-mail: a quarter of the monthly allowance, and at least this many. */
const spendFloor = () => {
  const n = Number(process.env.CREDIT_ALERT_PER_HOUR);
  return Number.isFinite(n) && n > 0 ? n : 300;
};

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

async function mail(to: string[], subject: string, lines: string[]) {
  if (!to.length) return;
  await sendMail({
    to,
    subject,
    html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(''),
    text: lines.join('\n\n'),
    purpose: 'alert',
  });
}

async function ownerOf(admin: Admin, workspaceId: string): Promise<{ email: string; name: string } | null> {
  const { data: ws } = await admin.from('workspaces').select('name, owner_id').eq('id', workspaceId).maybeSingle();
  const w = ws as { name: string; owner_id: string | null } | null;
  if (!w?.owner_id) return null;
  const { data } = await admin.auth.admin.getUserById(w.owner_id);
  return data?.user?.email ? { email: data.user.email, name: w.name } : null;
}

/** True for the first caller within `seconds`: one alert per subject per period. */
const firstTime = async (admin: Admin, key: string, seconds: number) => (await acquireWorkerLock(admin as any, `alert:${key}`, seconds)).acquired;

export async function runSecurityAlerts(admin: Admin = createAdminClient(), now: Date = new Date()): Promise<{ spend: number; webhooks: number }> {
  const sent = { spend: 0, webhooks: 0 };
  const since = new Date(now.getTime() - HOUR).toISOString();
  const floor = spendFloor();

  const { data: rows } = await admin
    .from('ai_credit_ledger')
    .select('workspace_id, credits_delta')
    .eq('status', 'settled')
    .lt('credits_delta', 0)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5000);
  const spent = new Map<string, number>();
  for (const r of (rows || []) as Array<{ workspace_id: string; credits_delta: number }>) {
    spent.set(r.workspace_id, (spent.get(r.workspace_id) || 0) - Number(r.credits_delta || 0));
  }

  for (const [workspaceId, amount] of spent) {
    if (amount < floor) continue;
    const { data: pool } = await admin.from('workspace_ai_credits').select('monthly_allowance, balance').eq('workspace_id', workspaceId).maybeSingle();
    const p = pool as { monthly_allowance: number; balance: number } | null;
    if (amount < Math.max(floor, Number(p?.monthly_allowance || 0) * 0.25)) continue;
    if (!(await firstTime(admin, `spend:${workspaceId}`, 86_400))) continue;
    const owner = await ownerOf(admin, workspaceId);
    const used = `${Math.round(amount).toLocaleString('en-IN')} credits were used in the last hour`;
    await mail(owner ? [owner.email] : [], 'Your credits are being used faster than usual', [
      `${used} in ${owner?.name || 'your workspace'}. ${Math.floor(Number(p?.balance || 0)).toLocaleString('en-IN')} are left.`,
      'If you expected this, there is nothing to do. If not, pause your campaigns and AI replies, check who is in your team, and tell ScalePods support from the Help button.',
    ]);
    await mail(EMAIL_ERROR_EMAILS, 'Unusual credit spending', [`Workspace ${workspaceId}: ${used}.`]);
    sent.spend++;
  }

  const { count } = await admin
    .schema('ops')
    .from('billing_webhook_events')
    .select('id', { count: 'exact', head: true })
    .eq('signature_valid', false)
    .gte('created_at', since);
  if ((count || 0) >= FORGED_WEBHOOKS_PER_HOUR && (await firstTime(admin, 'billing_webhook_signature', 6 * 3600))) {
    await mail(EMAIL_ERROR_EMAILS, 'Billing webhooks with a wrong signature', [
      `${count} Razorpay webhook calls in the last hour had a wrong signature and were refused.`,
      'Either RAZORPAY_WEBHOOK_SECRET does not match the one in Razorpay, or someone is sending forged calls.',
    ]);
    sent.webhooks++;
  }
  return sent;
}

/** Tells the owner about a change to who can get into their workspace. */
export async function alertTeamChange(workspaceId: string, what: string, alsoTo: string[] = []): Promise<void> {
  try {
    const admin = createAdminClient();
    const owner = await ownerOf(admin, workspaceId);
    const to = [...new Set([...(owner ? [owner.email] : []), ...alsoTo].filter(Boolean))];
    await mail(to, 'A change to your team', [
      `${what} (${owner?.name || 'your workspace'}).`,
      'If you did not expect this, open Settings, then Team, to remove the person or change their role.',
    ]);
  } catch (e: any) {
    console.warn('[alerts] team change:', e?.message || e);
  }
}
