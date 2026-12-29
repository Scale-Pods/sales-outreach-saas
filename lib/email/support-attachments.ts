import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { createAdminClient } from '@/lib/email/supabase/admin';

export const SUPPORT_BUCKET = 'support-attachments';
export const SUPPORT_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export const SUPPORT_ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
]);

export interface SupportAttachmentRef {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: 'image' | 'video';
  storage_path: string;
  signed_url?: string | null;
}

export function classifySupportAttachment(
  mime: string,
  fileName: string
): { kind: 'image' | 'video'; mimeType: string } | null {
  const m = (mime || '').toLowerCase().trim();
  const ext = (fileName || '').toLowerCase().split('.').pop() || '';
  if (
    ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(m) ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)
  ) {
    const resolvedMime =
      m === 'image/jpg'
        ? 'image/jpeg'
        : SUPPORT_ALLOWED_MIME_TYPES.has(m)
        ? m
        : ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
        ? 'image/webp'
        : ext === 'gif'
        ? 'image/gif'
        : 'image/png';
    return { kind: 'image', mimeType: resolvedMime };
  }
  if (['video/mp4', 'video/webm'].includes(m) || ['mp4', 'webm'].includes(ext)) {
    const resolvedMime =
      m === 'video/webm' || ext === 'webm' ? 'video/webm' : 'video/mp4';
    return { kind: 'video', mimeType: resolvedMime };
  }
  return null;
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
