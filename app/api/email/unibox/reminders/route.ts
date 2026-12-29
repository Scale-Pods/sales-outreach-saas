import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { listReminders } from '@/lib/email/reminders';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const reminders = await listReminders(createAdminClient(), workspace.id);
    return NextResponse.json({ success: true, supported: reminders !== null, reminders: reminders || [] });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'unibox:reminders', action: 'list', fallbackMessage: 'Failed to load reminders', request });
  }
}
