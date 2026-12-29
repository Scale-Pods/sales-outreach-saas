import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { VERIFICATION_RESEND_COOLDOWN_MS } from '@/lib/email/notification-recipients';
import { createRecipientVerificationToken } from '@/lib/email/notification-tokens';
import {
  renderRecipientVerificationEmail,
  resolveAlertAppBaseUrl,
} from '@/lib/email/notification-template';
import { sendMailDetailed } from '@/lib/platform/mailer';

export const dynamic = 'force-dynamic';

const PatchRecipientSchema = z.object({
  display_name: z.string().trim().max(120).nullable().optional(),
  categories: z
    .array(z.enum(['positive', 'negative', 'ooo', 'all', 'disconnect']))
    .min(1)
    .max(5)
    .optional(),
  disabled: z.boolean().optional(),
  resend_verification: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'notification_recipients_patch',
      limit: 40,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const { data: existing, error: fetchErr } = await admin
      .from('notification_recipients')
      .select(
        'id, workspace_id, scope, campaign_id, email, display_name, categories, status, verification_sent_at, verified_at, unsubscribed_at, consecutive_failures, last_error, created_by, created_at'
      )
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ success: false, error: 'Recipient not found' }, { status: 404 });
    }

    if (existing.scope === 'workspace') {
      await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Only workspace owners or admins can update workspace recipients'
      );
    } else {
      await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin', 'member'],
        'Campaign edit access required'
      );
    }

    const parsedJson = await readBoundedJson<unknown>(request, { input: {}, maxBytes: 16 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = PatchRecipientSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid update payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.resend_verification) {
      if (existing.status === 'verified') {
        return NextResponse.json(
          { success: false, error: 'Recipient is already verified.' },
          { status: 400 }
        );
      }
      const lastSentMs = existing.verification_sent_at
        ? new Date(existing.verification_sent_at).getTime()
        : 0;
      const elapsed = Date.now() - lastSentMs;
      if (lastSentMs > 0 && elapsed < VERIFICATION_RESEND_COOLDOWN_MS) {
        const waitSec = Math.ceil((VERIFICATION_RESEND_COOLDOWN_MS - elapsed) / 1000);
        return NextResponse.json(
          {
            success: false,
            error: `Please wait ${waitSec}s before resending verification email.`,
          },
          { status: 429 }
        );
      }

      const nowIso = new Date().toISOString();
      const { token, tokenHash } = createRecipientVerificationToken({
        recipientId: existing.id,
        workspaceId: workspace.id,
        email: existing.email,
      });

      await admin
        .from('notification_recipients')
        .update({
          verification_token_hash: tokenHash,
          verification_sent_at: nowIso,
          status: 'pending',
        })
        .eq('id', existing.id)
        .eq('workspace_id', workspace.id);

      const baseUrl = resolveAlertAppBaseUrl();
      const verifyUrl = `${baseUrl}/api/email/notifications/verify?token=${encodeURIComponent(token)}`;
      const emailContent = renderRecipientVerificationEmail({
        recipientEmail: existing.email,
        workspaceName: workspace.name || 'ScalePods Workspace',
        verifyUrl,
      });

      const sendRes = await sendMailDetailed({
        to: existing.email,
        fromName: 'ScalePods',
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        purpose: 'verification',
      });

      if (!sendRes.ok) {
        return NextResponse.json(
          { success: false, error: sendRes.error || 'Failed to send verification email' },
          { status: 502 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Verification email sent to ${existing.email}.`,
      });
    }

    const patch: Record<string, any> = {};
    if (parsed.data.display_name !== undefined) patch.display_name = parsed.data.display_name;
    if (parsed.data.categories !== undefined) {
      patch.categories = Array.from(new Set(parsed.data.categories));
    }
    if (parsed.data.disabled !== undefined) {
      patch.status = parsed.data.disabled
        ? 'disabled'
        : existing.verified_at
        ? 'verified'
        : 'pending';
    }

    const { data: updated, error: updErr } = await admin
      .from('notification_recipients')
      .update(patch)
      .eq('id', existing.id)
      .eq('workspace_id', workspace.id)
      .select(
        'id, workspace_id, scope, campaign_id, email, display_name, categories, status, verification_sent_at, verified_at, unsubscribed_at, consecutive_failures, created_at'
      )
      .single();

    if (updErr) {
      return safeApiError(updErr, {
        service: 'notifications:recipients',
        action: 'patch',
        fallbackMessage: 'Failed updating recipient',
        request,
      });
    }

    await admin
      .from('workspaces')
      .update({ migrated_to_recipients_at: new Date().toISOString() })
      .eq('id', workspace.id)
      .is('migrated_to_recipients_at', null);

    return NextResponse.json({ success: true, recipient: updated });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'notifications:recipients',
      action: 'patch_error',
      fallbackMessage: 'Failed updating notification recipient',
      request,
    });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const { data: existing } = await admin
      .from('notification_recipients')
      .select('id, scope')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Recipient not found' }, { status: 404 });
    }

    if (existing.scope === 'workspace') {
      await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Only workspace owners or admins can remove workspace recipients'
      );
    } else {
      await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin', 'member'],
        'Campaign edit access required'
      );
    }

    const { error } = await admin
      .from('notification_recipients')
      .delete()
      .eq('id', params.id)
      .eq('workspace_id', workspace.id);

    if (error) {
      return safeApiError(error, {
        service: 'notifications:recipients',
        action: 'delete',
        fallbackMessage: 'Failed removing recipient',
        request,
      });
    }

    await admin
      .from('workspaces')
      .update({ migrated_to_recipients_at: new Date().toISOString() })
      .eq('id', workspace.id)
      .is('migrated_to_recipients_at', null);

    return NextResponse.json({ success: true });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'notifications:recipients',
      action: 'delete_error',
      fallbackMessage: 'Failed deleting notification recipient',
      request,
    });
  }
}
