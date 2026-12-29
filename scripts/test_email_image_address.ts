// Pictures in emails use the app's own address, never the storage address.
import assert from 'assert';
import { editorImageSrc, emailImageProxyUrl, rewriteStoredImageUrls, EMAIL_IMAGE_SEGMENT } from '../lib/email/email-image-url';

const path = '205b9f16-39c4-4719-a9d9-329d06856df4/2026-12/a0ff4bbd-717c-44f8-959e-067eed4ffb30.jpg';
const stored = `https://abc.supabase.co/storage/v1/object/public/email-images/${path}`;
const app = 'https://sales.example.com';

assert.strictEqual(emailImageProxyUrl(app + '/', path), `${app}/media/email/${path}`);
assert.strictEqual(editorImageSrc(stored), `/media/email/${path}`);
assert.strictEqual(editorImageSrc(`${app}/media/email/${path}`), `/media/email/${path}`);
assert.strictEqual(editorImageSrc('https://cdn.other.com/a.png'), 'https://cdn.other.com/a.png');
assert.strictEqual(rewriteStoredImageUrls(`<img src="${stored}">`, 'https://abc.supabase.co', app), `<img src="${app}/media/email/${path}">`);
// another project's storage, other buckets and odd paths are left alone
for (const other of [
  stored.replace('abc.', 'zzz.'),
  stored.replace('email-images', 'kb-files'),
  'https://abc.supabase.co/storage/v1/object/public/email-images/../../secret.png',
]) assert.strictEqual(rewriteStoredImageUrls(other, 'https://abc.supabase.co', app), other);
// the public picture route accepts only the names an upload makes
const [ws, month, file] = path.split('/');
assert(EMAIL_IMAGE_SEGMENT.workspace.test(ws) && EMAIL_IMAGE_SEGMENT.month.test(month) && EMAIL_IMAGE_SEGMENT.file.test(file));
for (const bad of ['..', '%2e%2e', 'a.svg', `${ws}.jpg/..`, '']) assert(!EMAIL_IMAGE_SEGMENT.file.test(bad) && !EMAIL_IMAGE_SEGMENT.workspace.test(bad));
console.log('ok email pictures use the app address');
