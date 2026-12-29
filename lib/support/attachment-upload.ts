/**
 * Support ticket screenshots and videos. The file goes from the browser straight to private storage with a
 * one-off upload token: our own server only takes about 4.5 MB per request, so a video sent through it was
 * refused before the app saw it. Safe to import from the browser.
 */
export const SUPPORT_BUCKET = 'support-attachments';
export const SUPPORT_MAX_FILE_BYTES = 25 * 1024 * 1024; // matches the bucket's file_size_limit
export const SUPPORT_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm';

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/** The type we store a file as: the browser's, or the file name's when the browser gives none we know. */
export function classifySupportAttachment(
  mime: string,
  fileName: string
): { kind: 'image' | 'video'; mimeType: string } | null {
  const given = (mime || '').toLowerCase().trim();
  const known = given === 'image/jpg' ? 'image/jpeg' : given;
  const extension = (fileName || '').toLowerCase().split('.').pop() || '';
  const mimeType = SUPPORT_ACCEPT.split(',').includes(known) ? known : TYPE_BY_EXTENSION[extension];
  if (!mimeType) return null;
  return { kind: mimeType.startsWith('video/') ? 'video' : 'image', mimeType };
}

/** Why this file can't be attached, in words for the person attaching it; null when it can. */
export function supportFileProblem(file: { name: string; type: string; size: number }): string | null {
  if (!classifySupportAttachment(file.type, file.name)) {
    return `“${file.name}” can't be attached. Use a PNG, JPEG, WEBP or GIF image, or an MP4 or WEBM video.`;
  }
  if (file.size <= 0) return `“${file.name}” is empty.`;
  if (file.size > SUPPORT_MAX_FILE_BYTES) {
    return `“${file.name}” is ${(file.size / (1024 * 1024)).toFixed(1)} MB. The limit is 25 MB: trim the video or lower its quality.`;
  }
  return null;
}
