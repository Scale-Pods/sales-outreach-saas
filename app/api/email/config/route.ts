import { NextResponse } from 'next/server';
import { getGoogleRedirectUri } from '@/lib/email/config';

export const dynamic = 'force-dynamic';

export async function GET() {
  const clientId = process.env.GCP_CLIENT_ID || '';
  const projectId = process.env.GCP_PROJECT || '';
  const redirectUri =
    process.env.GCP_redirect_uris ||
    process.env.GCP_REDIRECT_URIS ||
    getGoogleRedirectUri();

  return NextResponse.json({
    clientId,
    projectId,
    redirectUri,
    configured: Boolean(clientId && process.env.GCP_CLIENT_SECRET),
  });
}
