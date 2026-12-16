import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { generateReplyDraft } from '@/lib/email/supabase-ai-copilot';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ threadKey: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const threadKey = decodeURIComponent(params.threadKey);

    const { data: threadExists } = await supabase
      .from('messages')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .limit(1)
      .maybeSingle();

    if (!threadExists) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }

    const featureGate = await requirePlanFeature(workspace.id, 'ai_reply_copilot');
    if (featureGate) return featureGate;

    const { data: draft, error } = await supabase
      .from('ai_reply_drafts')
      .select('*')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return safeApiError(error, {
        service: 'unibox-ai-draft',
        action: 'fetch_draft',
        fallbackMessage: 'Failed to fetch AI draft.',
        request,
        workspaceId: workspace.id,
      });
    }

    return NextResponse.json({
      success: true,
      draft: draft || null,
    });
  } catch (error: any) {
    return safeApiError(error, {
      service: 'unibox-ai-draft',
      action: 'get_draft',
      fallbackMessage: 'Failed to fetch AI draft.',
      request,
    });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ threadKey: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'unibox_ai_draft',
      limit: 20,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const threadKey = decodeURIComponent(params.threadKey);

    const { data: threadExists } = await supabase
      .from('messages')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .limit(1)
      .maybeSingle();

    if (!threadExists) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }

    const featureGate = await requirePlanFeature(workspace.id, 'ai_reply_copilot');
    if (featureGate) return featureGate;
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const allowedTones = ['concise', 'push_for_call', 'handle_objection'] as const;
    const tone: (typeof allowedTones)[number] = allowedTones.includes(body.tone) ? body.tone : 'concise';
    // Free-text instruction goes straight into the LLM prompt: accept strings only
    // and cap the length so one request cannot inflate token spend.
    const customInstruction =
      typeof body.customInstruction === 'string' && body.customInstruction.trim()
        ? body.customInstruction.trim().slice(0, 500)
        : undefined;

    const draft = await generateReplyDraft({
      workspaceId: workspace.id,
      threadKey,
      tone,
      customInstruction,
    });

    return NextResponse.json({
      success: true,
      draft,
    });
  } catch (error: any) {
    return safeApiError(error, {
      service: 'unibox-ai-draft',
      action: 'generate_draft',
      fallbackMessage: 'Failed to generate AI draft.',
      request,
    });
  }
}
