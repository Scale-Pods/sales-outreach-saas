/**
 * Email image uploads and profile photo:
 *  - real file type is sniffed from bytes (PNG/JPEG/GIF only; SVG and renamed files refused)
 *  - uploads land in the caller's own workspace folder
 *  - the migration keeps the bucket public-read with writes limited to the member's own folder
 *  - the avatar route only removes old photos after the new one is saved
 *  - the sidebar shows the uploaded photo
 */
import fs from 'fs';
import path from 'path';
import { buildEmailImagePath, sniffEmailImageKind, EMAIL_IMAGE_MAX_BYTES } from '../lib/email/email-image-upload';

let failures = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}`, detail ?? '');
  }
}
const root = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0]);
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
check('png sniffed', sniffEmailImageKind(png) === 'png');
check('jpeg sniffed', sniffEmailImageKind(jpg) === 'jpeg');
check('gif sniffed', sniffEmailImageKind(gif) === 'gif');
check('svg refused', sniffEmailImageKind(svg) === null);
check('exe refused', sniffEmailImageKind(exe) === null);
check('2 MB limit', EMAIL_IMAGE_MAX_BYTES === 2 * 1024 * 1024);

const ws = '11111111-2222-3333-4444-555555555555';
const p = buildEmailImagePath(ws, 'jpeg', 'abc', new Date('2026-12-17T00:00:00Z'));
check('path starts with workspace folder', p.startsWith(`${ws}/`), p);
check('path shape', p === `${ws}/2026-12/abc.jpg`, p);

const route = read('app/api/email/images/route.ts');
check('route requires a signed-in user', /if \(!user\)/.test(route) && /status: 401/.test(route));
check('route uses the active workspace for the folder', /getActiveWorkspace\(supabase, user\)/.test(route) && /buildEmailImagePath\(workspace\.id/.test(route));
check('route sniffs bytes before upload', route.indexOf('sniffEmailImageKind') < route.indexOf('.upload('));
check('route never overwrites', /upsert: false/.test(route));

const mig = read('supabase/migrations/email/065_email_images_bucket.sql');
check('bucket is public read', /'email-images', 'email-images', true/.test(mig));
check('bucket size + type limits', /2097152/.test(mig) && /image\/png', 'image\/jpeg', 'image\/gif/.test(mig));
check('insert policy limited to own workspace folder', /FOR INSERT[\s\S]*TO authenticated[\s\S]*storage\.foldername\(name\)\)\[1\][\s\S]*get_user_workspace_ids/.test(mig));
check('no broad select policy', !/FOR SELECT/.test(mig));

const avatar = read('app/api/email/profile/avatar/route.ts');
const uploadAt = avatar.indexOf(".upload(objectPath");
const removeAt = avatar.indexOf(".remove(oldPaths)");
check('avatar removes old files only after the new upload', uploadAt > 0 && removeAt > uploadAt, { uploadAt, removeAt });

const layout = read('app/dashboard/layout.tsx');
check('sidebar shows profile photo', /userAvatarUrl/.test(layout) && /scalepods:profile-updated/.test(layout));

const popover = read('components/email/editor/ImagePopover.tsx');
check('editor offers an upload', /Upload picture/.test(popover) && /\/api\/email\/images/.test(popover));

if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log('ALL_EMAIL_IMAGES_AND_AVATAR_TESTS_PASS');
