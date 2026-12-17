import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';

export const dynamic = 'force-dynamic';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};

async function ensureAvatarsBucket(admin: ReturnType<typeof createAdminClient>) {
  const { data: bucket } = await admin.storage.getBucket('avatars');
  if (!bucket) {
    const { error } = await admin.storage.createBucket('avatars', {
      public: true,
      fileSizeLimit: MAX_AVATAR_BYTES,
      allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    });
    if (error && !error.message?.toLowerCase().includes('already exists')) {
      throw new Error(`Failed creating avatars bucket: ${error.message}`);
    }
  } else if (!bucket.public) {
    await admin.storage.updateBucket('avatars', {
      public: true,
      fileSizeLimit: MAX_AVATAR_BYTES,
      allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: 'No image file provided.' },
        { status: 400 }
      );
    }

    const ext = ALLOWED_MIME_EXT[file.type];
    if (!ext) {
      return NextResponse.json(
        { success: false, error: 'Invalid file type. Upload a PNG, JPG, or WebP image.' },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Profile image must be 2 MB or smaller.' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    await ensureAvatarsBucket(admin);

    // Note older files first, but only remove them once the new photo is saved, so a failed
    // upload never leaves the account without its current photo.
    const { data: existingFiles } = await admin.storage.from('avatars').list(user.id);

    const objectPath = `${user.id}/avatar-${Date.now()}.${ext}`;
    const bytes = new Uint8Array(await file.arrayBuffer());

    const { error: uploadErr } = await admin.storage
      .from('avatars')
      .upload(objectPath, bytes, {
        contentType: file.type,
        cacheControl: '31536000', // each upload gets a new name, so a long cache is safe
        upsert: true,
      });

    if (uploadErr) {
      return safeApiError(uploadErr, { service: 'profile:avatar', action: 'handler_error', fallbackMessage: 'Avatar upload failed', request });
    }

    const { data: pubData } = admin.storage.from('avatars').getPublicUrl(objectPath);
    const avatarUrl = pubData?.publicUrl || null;
    if (!avatarUrl) {
      return NextResponse.json(
        { success: false, error: 'Could not resolve public avatar URL' },
        { status: 500 }
      );
    }

    const { error: metaErr } = await admin.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...(user.user_metadata || {}),
        avatar_url: avatarUrl,
      },
    });

    if (metaErr) {
      await admin.storage.from('avatars').remove([objectPath]).catch(() => {});
      return safeApiError(metaErr, { service: 'profile:avatar', action: 'handler_error', fallbackMessage: 'Failed saving avatar URL', request });
    }

    // Clean up prior files for this user so storage stays bounded
    const newName = objectPath.split('/').pop();
    const oldPaths = (existingFiles || [])
      .filter((f) => f.name && f.name !== newName)
      .map((f) => `${user.id}/${f.name}`);
    if (oldPaths.length > 0) {
      await admin.storage.from('avatars').remove(oldPaths).catch(() => {});
    }

    return NextResponse.json({ success: true, avatar_url: avatarUrl });
  } catch (err: any) {
    console.error('POST /api/profile/avatar error:', err);
    return safeApiError(err, { service: 'profile:avatar', action: 'handler_error', fallbackMessage: 'Failed uploading profile picture', request });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const admin = createAdminClient();
    const { data: existingFiles } = await admin.storage.from('avatars').list(user.id);
    if (existingFiles && existingFiles.length > 0) {
      const oldPaths = existingFiles.map((f) => `${user.id}/${f.name}`);
      await admin.storage.from('avatars').remove(oldPaths).catch(() => {});
    }

    const { error: metaErr } = await admin.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...(user.user_metadata || {}),
        avatar_url: null,
      },
    });

    if (metaErr) {
      return safeApiError(metaErr, { service: 'profile:avatar', action: 'handler_error', fallbackMessage: 'Failed removing profile picture', request });
    }

    return NextResponse.json({ success: true, avatar_url: null });
  } catch (err: any) {
    console.error('DELETE /api/profile/avatar error:', err);
    return safeApiError(err, { service: 'profile:avatar', action: 'handler_error', fallbackMessage: 'Failed removing profile picture', request });
  }
}
