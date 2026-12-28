import { NextRequest, NextResponse } from 'next/server';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { classifyInboundReply } from '@/lib/email/supabase-ai-copilot';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    // Each call is a paid AI request: rate limit per user and bound the input.
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'ai_classify',
      limit: 30,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user);
    const parsed = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 64 * 1024 });
    if (!parsed.ok) return parsed.response;
    const body: Record<string, any> = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    const text = typeof body.text === 'string' ? body.text.slice(0, 20_000) : '';
    const subject = typeof body.subject === 'string' ? body.subject.slice(0, 300) : undefined;

    if (!text.trim()) {
      return NextResponse.json(
        { success: false, error: 'Text content is required for classification' },
        { status: 400 }
      );
    }

    const classification = await classifyInboundReply({
      workspaceId: workspace.id,
      inboundBody: text,
      subject,
    });

    return NextResponse.json({
      success: true,
      classification,
    });
  } catch (error: any) {
    console.error('POST /api/ai/classify error:', error);
    return safeApiError(error, { service: 'ai:classify', action: 'handler_error', fallbackMessage: 'Failed to classify text', request });
  }
}
