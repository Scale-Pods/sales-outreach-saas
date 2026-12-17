import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { buildSampleEmails } from '@/lib/email/admin/sample-emails';
import { getAppBaseUrl } from '@/lib/email/app-url';
import { mailConfigured, sendMail } from '@/lib/platform/mailer';

export const dynamic = 'force-dynamic';

/**
 * POST /api/email/admin/samples
 * Sends one "[Sample]" copy of every ScalePods e-mail to the signed-in admin's own address only.
 * There is no recipient field on purpose: samples can never reach a customer or a lead.
 * The campaign sample's unsubscribe link is a test link, so clicking it suppresses nobody.
 */
type SamplesResult = {
  ok: boolean;
  error?: string;
  to?: string;
  sent?: number;
  total?: number;
  results?: Array<{ key: string; label: string; subject: string; sent: boolean }>;
};

export async function POST(request: NextRequest) {
  return withAdminAction<SamplesResult>(
    {
      perm: 'inbox.test',
      action: 'admin.samples.send',
      reason: 'Send sample e-mails to own address',
      req: request,
    },
    async (_opsDb, publicDb, admin) => {
      const to = String(admin.email || '').trim().toLowerCase();
      if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return { result: { ok: false, error: 'Your admin account has no e-mail address to send to.' } };
      }
      if (!mailConfigured()) {
        return { result: { ok: false, error: 'The platform mailer is not set up, so samples cannot be sent.' } };
      }

      const { data: membership } = await publicDb
        .from('workspace_members')
        .select('workspace_id, workspaces(name, default_timezone)')
        .eq('user_id', admin.userId)
        .limit(1)
        .maybeSingle();
      const workspaceId = (membership as any)?.workspace_id || '00000000-0000-0000-0000-000000000000';
      const workspaceName = (membership as any)?.workspaces?.name || 'Sample workspace';
      const timezone = (membership as any)?.workspaces?.default_timezone || 'Asia/Kolkata';

      const samples = buildSampleEmails({
        appUrl: getAppBaseUrl(request),
        workspaceId,
        workspaceName,
        toEmail: to,
        timezone,
      });

      const results: Array<{ key: string; label: string; subject: string; sent: boolean }> = [];
      for (const s of samples) {
        const sent = await sendMail({ purpose: 'alert', to, subject: s.subject, html: s.html, text: s.text, fromName: 'ScalePods' }).catch(() => false);
        results.push({ key: s.key, label: s.label, subject: s.subject, sent });
      }
      const sentCount = results.filter((r) => r.sent).length;
      return {
        result: { ok: sentCount > 0, to, sent: sentCount, total: results.length, results },
        after: { to, sent: sentCount, total: results.length },
      };
    }
  );
}
