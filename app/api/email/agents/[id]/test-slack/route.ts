import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getAppUrl } from '@/lib/email/config';
import { buildSlackTestMessage, decryptSlackWebhook, postSlackWebhook } from '@/lib/email/slack-alerts';

export const dynamic = 'force-dynamic';

/** Posts a test message to the agent's saved Slack webhook. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const agentId = (await context.params).id;

    const { data: agent, error } = await supabase
      .from('workspace_agents')
      .select('id, name, agent_type, slack_webhook_url')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    if (error && (error.code === '42703' || /column/i.test(error.message || ''))) {
      return NextResponse.json(
        { success: false, error: 'Slack alerts need a database update first.' },
        { status: 409 }
      );
    }
    if (!agent || agent.agent_type !== 'deliverability_agent') {
      return NextResponse.json({ success: false, error: 'Deliverability agent not found' }, { status: 404 });
    }
    const url = decryptSlackWebhook(agent.slack_webhook_url);
    if (!url) {
      return NextResponse.json({ success: false, error: 'Save a Slack webhook URL first.' }, { status: 400 });
    }

    const limited = await enforcePersistentRateLimit({
      namespace: 'agent_test_slack',
      limit: 10,
      windowMs: 3_600_000,
      userId: `ws:${workspace.id}`,
      request,
    });
    if (limited) return limited;

    const res = await postSlackWebhook(url, buildSlackTestMessage(agent.name || 'Deliverability Agent', `${getAppUrl()}/dashboard/email?tab=agents`));
    if (!res.ok) {
      const gone = res.status === 404 || res.status === 403 || res.status === 410;
      return NextResponse.json(
        {
          success: false,
          error: gone
            ? 'Slack says this webhook no longer works. Make a new one in Slack and paste it here.'
            : "Slack didn't accept the test message. Try again in a minute.",
        },
        { status: 502 }
      );
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return safeApiError(err, { service: 'agents:[id]:test-slack', action: 'handler_error', fallbackMessage: 'Slack test failed', request });
  }
}
