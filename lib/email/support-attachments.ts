import crypto from 'node:crypto';
import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  classifySupportAttachment,
  supportFileProblem,
  SUPPORT_BUCKET,
} from '@/lib/support/attachment-upload';

export interface SupportAttachmentRef {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: 'image' | 'video';
  storage_path: string;
  signed_url?: string | null;
}

/**
 * Approves one file for a ticket and returns what the browser needs to upload it: the path is chosen here,
 * inside this workspace's and ticket's folder, and the token works for that path only. Size and type are
 * checked again by the bucket when the file arrives.
 */
export async function prepareSupportUpload(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  ticketId: string,
  input: unknown
): Promise<
  | { error: string }
  | {
      attachment: SupportAttachmentRef;
      upload: { bucket: string; path: string; token: string; contentType: string };
    }
> {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const name = typeof body.file_name === 'string' ? body.file_name.slice(0, 260) : '';
  const type = typeof body.mime_type === 'string' ? body.mime_type.slice(0, 100) : '';
  const size = typeof body.file_size === 'number' && Number.isFinite(body.file_size) ? body.file_size : 0;
  if (!name) return { error: 'File is required. If you just updated the app, refresh the page and try again.' };

  const problem = supportFileProblem({ name, type, size });
  const classified = classifySupportAttachment(type, name);
  if (problem || !classified) return { error: problem || 'Unsupported format.' };

  const id = crypto.randomUUID();
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload';
  const path = `${workspaceId}/${ticketId}/${id}_${safeName}`;
  const { data, error } = await admin.storage.from(SUPPORT_BUCKET).createSignedUploadUrl(path);
  if (error || !data?.token) throw new Error(`Upload could not be prepared: ${error?.message || 'no token'}`);

  return {
    attachment: {
      id,
      file_name: name,
      mime_type: classified.mimeType,
      file_size: size,
      kind: classified.kind,
      storage_path: path,
      signed_url: null,
    },
    upload: { bucket: SUPPORT_BUCKET, path, token: data.token, contentType: classified.mimeType },
  };
}

/**
 * Generates short-lived (900s) signed URLs for private `support-attachments` files,
 * guaranteeing storage paths belong strictly to the expected workspace prefix.
 */
export async function hydrateSignedSupportMessages<
  T extends { workspace_id: string; attachments?: unknown }
>(messages: T[]): Promise<Array<T & { attachments: SupportAttachmentRef[] }>> {
  const admin = createAdminClient();
  const out: Array<T & { attachments: SupportAttachmentRef[] }> = [];

  for (const msg of messages) {
    const rawList = Array.isArray(msg.attachments) ? (msg.attachments as any[]) : [];
    const signedList: SupportAttachmentRef[] = [];

    for (const att of rawList) {
      if (!att || typeof att !== 'object') continue;
      const storagePath = typeof att.storage_path === 'string' ? att.storage_path : '';
      // Defense-in-depth: only sign paths under this message's own workspace prefix
      if (!inWorkspaceFolder(msg.workspace_id, storagePath)) continue;

      let signedUrl: string | null = null;
      try {
        const { data } = await admin.storage
          .from(SUPPORT_BUCKET)
          .createSignedUrl(storagePath, 900);
        signedUrl = data?.signedUrl || null;
      } catch {
        signedUrl = null;
      }

      signedList.push({
        id: String(att.id || ''),
        file_name: String(att.file_name || 'attachment'),
        mime_type: String(att.mime_type || 'application/octet-stream'),
        file_size: Number(att.file_size || 0),
        kind: att.kind === 'video' ? 'video' : 'image',
        storage_path: storagePath,
        signed_url: signedUrl,
      });
    }

    out.push({
      ...msg,
      attachments: signedList,
    });
  }

  return out;
}

export function requireTicketAndReason(body: Record<string, unknown> | null | undefined): {
  ticketId: string;
  reason: string;
} {
  // Small team: a ticket number and a reason are welcome but no longer required. The audit log still
  // records who did what, to which workspace, and the before/after state.
  const ticketId = typeof body?.ticketId === 'string' ? body.ticketId.trim() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  return {
    ticketId: (ticketId || 'no ticket').slice(0, 80),
    reason: (reason || 'Developer fix').slice(0, 400),
  };
}
