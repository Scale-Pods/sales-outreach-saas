/**
 * Addresses for pictures used inside emails.
 *
 * Pictures are stored in the public `email-images` bucket, but the storage address is never put in
 * front of users or recipients: emails and the editor use `/media/email/<path>` on the app's own
 * domain, which app/media/email/[ws]/[month]/[file]/route.ts reads from storage.
 */
import { EMAIL_IMAGES_BUCKET } from './email-image-upload';

export const EMAIL_IMAGE_PROXY_PREFIX = '/media/email/';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const MONTH = '\\d{4}-(?:0[1-9]|1[0-2])';
const FILE = `${UUID}\\.(?:png|jpg|gif)`;

export const EMAIL_IMAGE_SEGMENT = {
  workspace: new RegExp(`^${UUID}$`, 'i'),
  month: new RegExp(`^${MONTH}$`),
  file: new RegExp(`^${FILE}$`, 'i'),
};

/** "{workspace}/{yyyy-mm}/{uuid}.{ext}": the only shape an upload ever has. */
const OBJECT_PATH = `${UUID}/${MONTH}/${FILE}`;

const STORED_PATH_RE = new RegExp(
  `(?:${EMAIL_IMAGE_PROXY_PREFIX}|/storage/v1/object/public/${EMAIL_IMAGES_BUCKET}/)(${OBJECT_PATH})$`,
  'i'
);

export function emailImageProxyUrl(origin: string, objectPath: string): string {
  return `${origin.replace(/\/+$/, '')}${EMAIL_IMAGE_PROXY_PREFIX}${objectPath}`;
}

/**
 * The address the editor and previews load a picture from. Our own uploads load from this site,
 * whichever form the saved email holds; anything else is returned unchanged.
 */
export function editorImageSrc(url: string): string {
  const match = String(url || '').match(STORED_PATH_RE);
  return match ? `${EMAIL_IMAGE_PROXY_PREFIX}${match[1]}` : url;
}

/**
 * Swaps the storage address of our own uploads for the app's address, for emails saved before the
 * app had its own picture address. Only this project's storage host is touched.
 */
export function rewriteStoredImageUrls(html: string, storageBaseUrl: string, appOrigin: string): string {
  if (!html || !storageBaseUrl || !appOrigin) return html;
  let storageOrigin = '';
  try {
    storageOrigin = new URL(storageBaseUrl).origin;
  } catch {
    return html;
  }
  const escaped = storageOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}/storage/v1/object/public/${EMAIL_IMAGES_BUCKET}/(${OBJECT_PATH})`, 'gi');
  return html.replace(re, (_full, path: string) => emailImageProxyUrl(appOrigin, path));
}
