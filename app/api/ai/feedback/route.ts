import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const FeedbackSchema = z.object({
  conversationId: z.string().trim().min(1).max(160),
  messageId: z.string().trim().min(1).max(160),
  rating: z.enum(['up', 'down']),
  reason: z.string().trim().max(500).optional().nullable(),
});

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 16 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = FeedbackSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid feedback payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { error } = await supabase.from('ai_message_feedback').upsert(
      {
        workspace_id: workspace.id,
        user_id: user.id,
        conversation_id: parsed.data.conversationId,
        message_id: parsed.data.messageId,
        rating: parsed.data.rating,
        reason: parsed.data.reason || null,
      },
      { onConflict: 'workspace_id,user_id,message_id' }
    );

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'ai_feedback',
      action: 'submit',
      fallbackMessage: 'Failed to submit message feedback',
      request,
    });
  }
}
