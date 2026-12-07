import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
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

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json().catch(() => ({}));
    const text = body.text || '';

    if (!text.trim()) {
      return NextResponse.json(
        { success: false, error: 'Text content is required for classification' },
        { status: 400 }
      );
    }

    const classification = await classifyInboundReply({
      workspaceId: workspace.id,
      inboundBody: text,
      subject: body.subject,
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
