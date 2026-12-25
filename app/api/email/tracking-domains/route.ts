import { NextRequest, NextResponse } from 'next/server';
import { publicMessage } from '@/lib/email/public-message';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { listTrackingDomains, createTrackingDomain } from '@/lib/email/tracking-domains';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const domains = await listTrackingDomains(workspace.id);

    return NextResponse.json({ success: true, domains });
  } catch (err: any) {
    return safeApiError(err, { service: 'tracking-domains', action: 'handler_error', fallbackMessage: 'Failed to list tracking domains', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Adding a tracking domain');

    if (!roleGuard.authorized) return roleGuard.response;
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
    const domain = (body.domain || '').trim();

    if (!domain) {
      return NextResponse.json(
        { success: false, error: 'Domain name is required' },
        { status: 400 }
      );
    }

    const newDomain = await createTrackingDomain(workspace.id, domain);

    return NextResponse.json({ success: true, domain: newDomain });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: publicMessage(err, 'Failed to register tracking domain') },
      { status: 400 }
    );
  }
}
