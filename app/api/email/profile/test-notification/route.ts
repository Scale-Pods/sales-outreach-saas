import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getWorkspaceNotificationSettings, sendTestReplyNotification } from '@/lib/email/reply-notifications';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const settings = await getWorkspaceNotificationSettings(workspace.id);
    const targetEmail = (typeof body.notify_email === 'string' && body.notify_email.trim())
      ? body.notify_email.trim()
      : settings.notify_email;

    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      return NextResponse.json(
        { success: false, error: 'Enter a valid Notification Email address first.' },
        { status: 400 }
      );
    }

    const res = await sendTestReplyNotification({
      workspaceId: workspace.id,
      notifyEmail: targetEmail,
    });

    if (!res.delivered) {
      return NextResponse.json(
        {
          success: false,
          delivered: false,
          provider: res.provider || null,
          error:
            res.error ||
            'Connect and activate at least one workspace email account before sending test alerts.',
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      success: true,
      delivered: true,
      provider: res.provider || null,
      message: res.error
        ? `Test alert logged for ${targetEmail} (${res.error})`
        : `Test notification dispatched to ${targetEmail} via ${res.provider || res.fromEmail}`,
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'profile:test-notification', action: 'handler_error', fallbackMessage: 'Failed sending test notification', request });
  }
}
