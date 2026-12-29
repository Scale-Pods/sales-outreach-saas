/** Turns a chat's stored uploads into what the model reads: pictures inline, everything else as text. */
import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import type { createAdminClient } from '@/lib/email/supabase/admin';
import type { RoutedImageAttachment } from '@/lib/email/ai-model-router';

export interface StoredUpload {
  id: string;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
  kind: string;
  storage_path: string;
  extracted_text: string | null;
}

const BLOCK_CHARS = 32_000;

export async function gatherAttachments(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  uploads: StoredUpload[]
) {
  const images: RoutedImageAttachment[] = [];
  const documentBlocks: string[] = [];
  const kinds: Array<{ kind: string }> = [];
  const meta: Array<Record<string, any>> = [];

  for (const u of uploads) {
    kinds.push({ kind: u.kind });
    let signedUrl: string | null = null;
    if (u.kind === 'image') {
      let loaded = false;
      if (inWorkspaceFolder(workspaceId, u.storage_path)) {
        try {
          const bucket = admin.storage.from('ai-agent-uploads');
          const { data: signed } = await bucket.createSignedUrl(u.storage_path, 900);
          signedUrl = signed?.signedUrl || null;
          const { data: blob, error } = await bucket.download(u.storage_path);
          if (!error && blob) {
            const mime = u.mime_type || 'image/png';
            images.push({ mime_type: mime, signed_url: `data:${mime};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}` });
            loaded = true;
          }
        } catch (e) {
          console.warn('[ai/chat] image not loaded:', (e as Error)?.message);
        }
      }
      if (!loaded) documentBlocks.push(`\n[The picture "${u.file_name}" could not be opened. Tell them, and ask them to attach it again.]`);
    } else {
      const text = String(u.extracted_text || '').slice(0, BLOCK_CHARS);
      const what = u.kind === 'audio' ? 'TRANSCRIPT OF ATTACHED AUDIO' : 'ATTACHED FILE';
      documentBlocks.push(
        text
          ? `\n[${what}: ${u.file_name}]\n${text}${(u.extracted_text || '').length > BLOCK_CHARS ? '\n(the rest of this file is not included)' : ''}\n[/${what}]`
          : `\n[No words could be read from "${u.file_name}". Tell them.]`
      );
    }
    meta.push({
      id: u.id,
      file_name: u.file_name,
      mime_type: u.mime_type,
      file_size: u.file_size,
      kind: u.kind,
      storage_path: u.storage_path,
      signed_url: signedUrl,
    });
  }
  return { images, documentBlocks, kinds, meta };
}
