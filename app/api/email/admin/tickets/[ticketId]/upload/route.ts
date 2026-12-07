import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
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
  const { ticketId } = await context.params;
  const validId = isValidUuid(ticketId);

  return withAdminAction(
    {
      perm: 'impersonate.write',
      action: 'admin.ticket.upload_attachment',
      ticketId: validId ? ticketId : null,
      reason: 'Upload support ticket attachment',
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_TICKET_ID', 'Invalid ticket ID format');
      }

      const { data: ticket } = await publicDb
        .from('support_tickets')
        .select('id, workspace_id')
        .eq('id', ticketId)
        .maybeSingle();

      if (!ticket || !ticket.workspace_id) {
        throw new AdminAuthError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
      }

      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        throw new AdminAuthError(400, 'FILE_REQUIRED', 'File is required');
      }
      if (file.size <= 0 || file.size > SUPPORT_MAX_FILE_BYTES) {
        throw new AdminAuthError(400, 'INVALID_FILE_SIZE', 'File must be between 1 byte and 25 MB');
      }

      const classified = classifySupportAttachment(file.type, file.name);
      if (!classified) {
        throw new AdminAuthError(
          400,
          'UNSUPPORTED_MIME',
          'Unsupported format. Allowed: PNG, JPEG, WEBP, GIF, MP4, WEBM.'
        );
      }

      const fileId = crypto.randomUUID();
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload';
      const storagePath = `${ticket.workspace_id}/${ticketId}/${fileId}_${safeName}`;
      const bytes = Buffer.from(await file.arrayBuffer());

      const { error: uploadErr } = await publicDb.storage
        .from(SUPPORT_BUCKET)
        .upload(storagePath, bytes, {
          contentType: classified.mimeType,
          upsert: false,
        });

      if (uploadErr) {
        throw new Error(`Upload failed: ${uploadErr.message}`);
      }

      const { data: signed } = await publicDb.storage
        .from(SUPPORT_BUCKET)
        .createSignedUrl(storagePath, 900);

      return {
        workspaceId: ticket.workspace_id,
        result: {
          attachment: {
            id: fileId,
            file_name: file.name,
            mime_type: classified.mimeType,
            file_size: file.size,
            kind: classified.kind,
            storage_path: storagePath,
            signed_url: signed?.signedUrl || null,
          },
        },
      };
    }
  );
}
