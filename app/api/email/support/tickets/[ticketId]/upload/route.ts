import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { isValidUuid } from '@/lib/email/admin/mask';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { safeApiError } from '@/lib/email/security';
import {
  classifySupportAttachment,
  SUPPORT_BUCKET,
  SUPPORT_MAX_FILE_BYTES,
} from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ ticketId: string }> }
) {
  try {
    const { ticketId } = await context.params;
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!isValidUuid(ticketId)) {
      return NextResponse.json({ success: false, error: 'Support ticket not found' }, { status: 404 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'support_ticket_upload',
      limit: 15,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from('support_tickets')
      .select('id, workspace_id')
      .eq('id', ticketId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found' }, { status: 404 });
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ success: false, error: 'File is required' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > SUPPORT_MAX_FILE_BYTES) {
      return NextResponse.json(
        { success: false, error: 'File must be between 1 byte and 25 MB' },
        { status: 400 }
      );
    }

    const classified = classifySupportAttachment(file.type, file.name);
    if (!classified) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unsupported format. Allowed: PNG, JPEG, WEBP, GIF, MP4, WEBM.',
        },
        { status: 400 }
      );
    }

    const fileId = crypto.randomUUID();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload';
    const storagePath = `${workspace.id}/${ticketId}/${fileId}_${safeName}`;
    const bytes = Buffer.from(await file.arrayBuffer());

    const { error: uploadErr } = await admin.storage
      .from(SUPPORT_BUCKET)
      .upload(storagePath, bytes, {
        contentType: classified.mimeType,
        upsert: false,
      });

    if (uploadErr) {
      console.error('[support] upload failed:', uploadErr.message);
      return NextResponse.json(
        { success: false, error: 'The file could not be uploaded. Please try again.' },
        { status: 500 }
      );
    }

    const { data: signed } = await admin.storage
      .from(SUPPORT_BUCKET)
      .createSignedUrl(storagePath, 900);

    return NextResponse.json({
      success: true,
      attachment: {
        id: fileId,
        file_name: file.name,
        mime_type: classified.mimeType,
        file_size: file.size,
        kind: classified.kind,
        storage_path: storagePath,
        signed_url: signed?.signedUrl || null,
      },
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'support:tickets:[ticketId]:upload',
      action: 'upload_error',
      request,
    });
  }
}
