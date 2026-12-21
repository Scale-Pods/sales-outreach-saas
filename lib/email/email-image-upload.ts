/**
 * Shared rules for images placed inside email bodies (bucket: email-images, migration 065).
 * Kept free of server-only imports so the verify script and the client can both use it.
 */
export const EMAIL_IMAGES_BUCKET = 'email-images';
export const EMAIL_IMAGE_MAX_BYTES = 2 * 1024 * 1024; // matches the bucket's file_size_limit
/** Widest image we keep. Emails render about 600px wide, so 1200px stays sharp on high-density screens. */
export const EMAIL_IMAGE_MAX_WIDTH = 1200;

export type EmailImageKind = 'png' | 'jpeg' | 'gif';

export const EMAIL_IMAGE_MIME: Record<EmailImageKind, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
};

/**
 * Detects the real image type from the first bytes, so a renamed file (say an .exe or SVG called
 * photo.png) is refused. SVG is never accepted: many mail clients block it and it can carry script.
 */
export function sniffEmailImageKind(bytes: Uint8Array): EmailImageKind | null {
  if (bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
    bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return 'gif';
  }
  return null;
}

/** Storage path for a new upload: "{workspace_id}/{yyyy-mm}/{uuid}.{ext}". */
export function buildEmailImagePath(workspaceId: string, kind: EmailImageKind, id: string, now: Date = new Date()): string {
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const ext = kind === 'jpeg' ? 'jpg' : kind;
  return `${workspaceId}/${month}/${id}.${ext}`;
}
