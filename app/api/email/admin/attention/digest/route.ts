import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { sendAttentionDigestNow } from '@/lib/email/admin/attention-digest-runner';

export const dynamic = 'force-dynamic';

/**
 * Today's attention digest on demand. { preview: true } returns it without sending;
 * otherwise it is e-mailed to the fixed ScalePods engineering list now, even on a quiet day.
 * The automatic morning send runs from the background tick and is not affected.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const preview = body?.preview === true;

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: preview ? 'admin.platform.digest_preview' : 'admin.platform.digest_send',
      reason: preview ? 'Preview the daily attention digest' : 'Send the daily attention digest now',
      req: request,
    },
    async (opsDb, publicDb) => {
      const out = await sendAttentionDigestNow(publicDb as any, opsDb as any, { preview });
      return {
        after: { preview, sent: out.sent, recipients: out.recipients.length, subject: out.preview.subject },
        result: {
          sent: out.sent,
          preview_only: preview,
          recipients: out.recipients,
          subject: out.preview.subject,
          text: out.preview.text,
        },
      };
    }
  );
}
