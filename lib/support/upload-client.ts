import { supportFileProblem } from '@/lib/support/attachment-upload';
import type { SupportAttachmentRef } from '@/lib/email/support-attachments';

/** Browser side: ask the ticket's upload route for a token, then send the file straight to storage. */
export async function uploadSupportFile(endpoint: string, file: File): Promise<SupportAttachmentRef> {
  const problem = supportFileProblem(file);
  if (problem) throw new Error(problem);

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_name: file.name, mime_type: file.type, file_size: file.size }),
  });
  // an error page from the host is plain text, so never assume the reply is JSON
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.upload) {
    throw new Error(json?.error || `“${file.name}” could not be uploaded (error ${res.status}). Please try again.`);
  }

  const { bucket, path, token, contentType } = json.upload;
  // loaded only when a file is actually attached: it is large, and most page views never need it
  const { createClient } = await import('@/lib/email/supabase/client');
  const { error } = await createClient()
    .storage.from(bucket)
    // the bucket checks the type the file arrives with, so send the one the server approved
    .uploadToSignedUrl(path, token, file.slice(0, file.size, contentType), { contentType });
  if (error) {
    console.error('[support] upload failed:', error.message);
    throw new Error(`“${file.name}” could not be uploaded. Check your connection and try again.`);
  }
  return json.attachment;
}
