import { NextRequest, NextResponse } from 'next/server';
import { resolveGoogleRedirectUri } from '@/lib/email/config';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const clientId = process.env.GCP_CLIENT_ID || '';
  const projectId = process.env.GCP_PROJECT || '';
  const redirectUri = resolveGoogleRedirectUri(request);

  return NextResponse.json({
    clientId,
    projectId,
    redirectUri,
    configured: Boolean(clientId && process.env.GCP_CLIENT_SECRET),
  });
}
