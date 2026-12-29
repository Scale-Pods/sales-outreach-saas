// Run: node --experimental-strip-types scripts/test_support_upload.ts
import assert from 'node:assert/strict';
import { classifySupportAttachment, supportFileProblem, SUPPORT_MAX_FILE_BYTES } from '../lib/support/attachment-upload.ts';

const MB = 1024 * 1024;
const file = (name: string, type: string, size: number) => ({ name, type, size });

// videos well over the host's ~4.5 MB request limit are accepted, up to the bucket's 25 MB
assert.equal(supportFileProblem(file('screen.mp4', 'video/mp4', 12 * MB)), null);
assert.equal(supportFileProblem(file('screen.webm', 'video/webm', SUPPORT_MAX_FILE_BYTES)), null);
assert.match(supportFileProblem(file('long.mp4', 'video/mp4', SUPPORT_MAX_FILE_BYTES + 1))!, /limit is 25 MB/);
assert.match(supportFileProblem(file('mac.mov', 'video/quicktime', MB))!, /MP4 or WEBM/);
assert.match(supportFileProblem(file('empty.png', 'image/png', 0))!, /empty/);
assert.match(supportFileProblem(file('notes.pdf', 'application/pdf', MB))!, /can't be attached/);

// the type sent to storage is one the bucket allows, even when the browser gives an odd or empty one
assert.deepEqual(classifySupportAttachment('', 'a.MP4'), { kind: 'video', mimeType: 'video/mp4' });
assert.deepEqual(classifySupportAttachment('image/jpg', 'a.jpg'), { kind: 'image', mimeType: 'image/jpeg' });
assert.deepEqual(classifySupportAttachment('application/octet-stream', 'a.webm'), { kind: 'video', mimeType: 'video/webm' });
assert.deepEqual(classifySupportAttachment('image/png', 'no-extension'), { kind: 'image', mimeType: 'image/png' });
assert.equal(classifySupportAttachment('text/html', 'a.html'), null);

console.log('support upload checks passed');
