import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import {
  buildEmailImagePath,
  EMAIL_IMAGE_MAX_BYTES,
  EMAIL_IMAGE_MIME,
  EMAIL_IMAGES_BUCKET,
  sniffEmailImageKind,
} from '@/lib/email/email-image-upload';
import { emailImageProxyUrl } from '@/lib/email/email-image-url';
import { getPublicLinkBase } from '@/lib/email/app-url';

export const dynamic = 'force-dynamic';

/**
 * Upload an image for use inside an email body.
 * The editor shrinks and re-encodes the image in the browser first (max 1200px wide, JPEG or PNG,
 * metadata removed). This route then checks the real file type, the size and the workspace, and
 * stores it under the caller's own workspace folder in the public email-images bucket.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'email_image_upload',
      limit: 20,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user);
    if (!workspace?.id) {
      return NextResponse.json({ success: false, error: 'No workspace found for this account.' }, { status: 403 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: 'No image file provided.' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > EMAIL_IMAGE_MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Images must be 2 MB or smaller after compression. Try a smaller image.' },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniffEmailImageKind(bytes);
    if (!kind) {
      return NextResponse.json(
        { success: false, error: 'Only PNG, JPG and GIF images can be used in emails.' },
        { status: 400 }
      );
    }

    const objectPath = buildEmailImagePath(workspace.id, kind, crypto.randomUUID());
    // The workspace was checked above, so the folder is always the caller's own. The service client
    // writes here (same pattern as the AI upload route); direct browser uploads are covered by the
    // storage policy in migration 065.
    const admin = createAdminClient();
    const { error: uploadErr } = await admin.storage.from(EMAIL_IMAGES_BUCKET).upload(objectPath, bytes, {
      contentType: EMAIL_IMAGE_MIME[kind],
      cacheControl: '31536000', // a year: each upload gets a new name, so the file never changes
      upsert: false,
    });
    if (uploadErr) {
      return safeApiError(uploadErr, {
        service: 'email:images',
        action: 'handler_error',
        fallbackMessage: 'Image upload failed',
        request,
      });
    }

    // The picture's address is on the app's own domain, so the storage address is never shown to
    // users or recipients. A developer machine has no public address, so it uses storage directly.
    const publicBase = getPublicLinkBase();
    const url = publicBase.reachable
      ? emailImageProxyUrl(publicBase.origin, objectPath)
      : admin.storage.from(EMAIL_IMAGES_BUCKET).getPublicUrl(objectPath).data?.publicUrl;
    if (!url) {
      return NextResponse.json({ success: false, error: 'Could not get the image link.' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      url,
      bytes: bytes.length,
      type: EMAIL_IMAGE_MIME[kind],
    });
  } catch (err: any) {
    return safeApiError(err, {
      service: 'email:images',
      action: 'handler_error',
      fallbackMessage: 'Image upload failed',
      request,
    });
  }
}
