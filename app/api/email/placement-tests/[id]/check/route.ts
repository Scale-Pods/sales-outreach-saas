import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { checkPlacement } from '@/lib/email/placement-test';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const limited = await enforcePersistentRateLimit({
      namespace: 'placement_check',
      limit: 30,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (limited) return limited;

    const admin = createAdminClient();
    const { data: test } = await admin
      .from('email_placement_tests')
      .select('id, sender_email, subject, results, created_at')
      .eq('workspace_id', workspace.id)
      .eq('id', /^[0-9a-f-]{36}$/i.test(id) ? id : '00000000-0000-0000-0000-000000000000')
      .maybeSingle();
    if (!test) return NextResponse.json({ success: false, error: 'Test not found' }, { status: 404 });

    const results = await checkPlacement(admin, workspace.id, test as any);
    const { error } = await admin
      .from('email_placement_tests')
      .update({ results })
      .eq('workspace_id', workspace.id)
      .eq('id', test.id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, test: { ...test, results } });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'placement-tests', action: 'check', fallbackMessage: "Couldn't check the inboxes. Try again.", request });
  }
}
