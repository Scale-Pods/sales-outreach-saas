import { NextRequest, NextResponse } from 'next/server';
import { EMAIL_IMAGE_SEGMENT } from '@/lib/email/email-image-url';
import { EMAIL_IMAGE_MAX_BYTES, EMAIL_IMAGES_BUCKET } from '@/lib/email/email-image-upload';

/**
 * Serves a picture used in an email from the app's own address. Public on purpose: the recipient's
 * mail client has no sign-in. It can only read one file of the `email-images` bucket (which is
 * already public), named by two random ids; nothing can be listed or written here.
 */
export async function GET(_request: NextRequest, context: { params: Promise<{ ws: string; month: string; file: string }> }) {
  const { ws, month, file } = await context.params;
  const notFound = () => new NextResponse('Not found', { status: 404 });
  if (!EMAIL_IMAGE_SEGMENT.workspace.test(ws) || !EMAIL_IMAGE_SEGMENT.month.test(month) || !EMAIL_IMAGE_SEGMENT.file.test(file)) {
    return notFound();
  }
  const base = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  if (!base) return notFound();

  try {
    // No headers from the visitor are passed on, so no cookie ever reaches storage.
    const res = await fetch(`${base}/storage/v1/object/public/${EMAIL_IMAGES_BUCKET}/${ws}/${month}/${file}`, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return notFound();
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^image\/(png|jpeg|gif)$/.test(type)) return notFound();
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > EMAIL_IMAGE_MAX_BYTES) return notFound();
    return new NextResponse(bytes, {
      headers: {
        'Content-Type': type,
        // each upload gets a new name, so a file never changes
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        // mail clients and web mail load pictures from other sites
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  } catch {
    return notFound();
  }
}
