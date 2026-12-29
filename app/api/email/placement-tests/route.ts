import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getAppUrl } from '@/lib/email/config';
import { MailInputError } from '@/lib/email/mail-extras';
import { planPlacementTest, sendPlacementEmails, MAX_TEST_INBOXES } from '@/lib/email/placement-test';
import { placementContent } from '@/lib/email/placement-content';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NEEDS_UPDATE = 'Placement tests need the database update (migration 082) first.';
const isMissingTable = (err: any) =>
  err && (err.code === '42P01' || err.code === 'PGRST205' || /email_placement_tests/.test(err.message || ''));

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const { data, error } = await createAdminClient()
      .from('email_placement_tests')
      .select('id, sender_email, subject, results, created_at')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(10);
    if (isMissingTable(error)) return NextResponse.json({ success: true, supported: false, tests: [] });
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, supported: true, tests: data || [] });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'placement-tests', action: 'list', fallbackMessage: 'Failed to load tests', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const limited = await enforcePersistentRateLimit({
      namespace: 'placement_test',
      limit: 5,
      windowMs: 60 * 60_000,
      userId: workspace.id,
      request,
    });
    if (limited) return limited;

    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const seedIds: string[] = Array.isArray(body.seedIds)
      ? body.seedIds.filter((x: unknown) => typeof x === 'string').slice(0, MAX_TEST_INBOXES + 1)
      : [];
    const admin = createAdminClient();

    // Make sure the result can be saved before any email goes out.
    const probe = await admin.from('email_placement_tests').select('id').limit(1);
    if (isMissingTable(probe.error)) {
      return NextResponse.json({ success: false, error: NEEDS_UPDATE }, { status: 400 });
    }

    const { data: accounts, error: accErr } = await admin
      .from('email_accounts')
      .select('*')
      .eq('workspace_id', workspace.id)
      .in('id', [String(body.senderId || ''), ...seedIds].filter((x) => /^[0-9a-f-]{36}$/i.test(x)));
    if (accErr) throw new Error(accErr.message);
    const sender = (accounts || []).find((a: any) => a.id === body.senderId);
    const seeds = planPlacementTest(
      sender,
      (accounts || []).filter((a: any) => seedIds.includes(a.id))
    );

    const mail = await placementContent(admin, {
      workspaceId: workspace.id,
      baseUrl: getAppUrl(request),
      sender,
      toEmail: seeds[0].email,
      campaignId: typeof body.campaignId === 'string' && body.campaignId ? body.campaignId : undefined,
      subject: body.subject,
      text: body.text,
    });
    const results = await sendPlacementEmails(admin, sender, seeds, mail);

    const { data: saved, error } = await admin
      .from('email_placement_tests')
      .insert({
        workspace_id: workspace.id,
        sender_account_id: sender.id,
        sender_email: sender.email,
        subject: mail.subject,
        results,
        created_by: user.id,
      })
      .select('id, sender_email, subject, results, created_at')
      .single();
    if (error || !saved) throw new Error(error?.message || 'Could not save the test');
    return NextResponse.json({ success: true, test: saved });
  } catch (err: any) {
    if (err instanceof MailInputError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'placement-tests', action: 'run', fallbackMessage: "The test didn't start. Try again.", request });
  }
}
