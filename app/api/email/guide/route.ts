import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  EMAIL_GUIDE_STATUSES,
  EMAIL_GUIDE_STEP_IDS,
  isValidGuideStatus,
  isValidGuideStepId,
  normalizeEmailGuideState,
  type EmailGuideState,
} from '@/lib/email/guide/types';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export interface GuidePatchValidationResult {
  ok: boolean;
  error?: string;
  nextState?: EmailGuideState;
}

export function applyEmailGuidePatch(
  current: EmailGuideState,
  body: Record<string, unknown>
): GuidePatchValidationResult {
  if (body.status !== undefined && !isValidGuideStatus(body.status)) {
    return {
      ok: false,
      error: `Invalid status. Allowed: ${EMAIL_GUIDE_STATUSES.join(', ')}`,
    };
  }
  if (body.stepId !== undefined && !isValidGuideStepId(body.stepId)) {
    return {
      ok: false,
      error: `Invalid stepId. Allowed: ${EMAIL_GUIDE_STEP_IDS.join(', ')}`,
    };
  }

  let visitedStepIds = current.visitedStepIds;
  if (body.visitedStepIds !== undefined) {
    if (!Array.isArray(body.visitedStepIds) || body.visitedStepIds.some((id) => !isValidGuideStepId(id))) {
      return {
        ok: false,
        error: 'visitedStepIds must be an array of valid step IDs.',
      };
    }
    visitedStepIds = Array.from(new Set(body.visitedStepIds));
  }

  const nextStepId = body.stepId !== undefined ? (body.stepId as EmailGuideState['stepId']) : current.stepId;
  const nextStatus = body.status !== undefined ? (body.status as EmailGuideState['status']) : current.status;

  if (nextStatus === 'active' && !visitedStepIds.includes(nextStepId)) {
    visitedStepIds = [...visitedStepIds, nextStepId];
  }

  return {
    ok: true,
    nextState: {
      status: nextStatus,
      stepId: nextStepId,
      visitedStepIds,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function GET(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.getUserById(user.id);
    if (error || !data?.user) {
      const state = normalizeEmailGuideState(user.user_metadata?.email_guide);
      return NextResponse.json({ success: true, state });
    }

    const state = normalizeEmailGuideState(data.user.user_metadata?.email_guide);
    return NextResponse.json({ success: true, state });
  } catch (error) {
    return safeApiError(error, {
      service: 'email-guide',
      action: 'get_guide_state',
      fallbackMessage: 'Failed to load email guide state.',
      request,
    });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const badInput = inputError(body);
    if (badInput) return badInput;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: userRes, error: fetchError } = await admin.auth.admin.getUserById(user.id);
    if (fetchError || !userRes?.user) {
      return NextResponse.json({ success: false, error: 'Unable to load user profile.' }, { status: 500 });
    }

    const existingMeta =
      userRes.user.user_metadata && typeof userRes.user.user_metadata === 'object'
        ? userRes.user.user_metadata
        : {};

    const current = normalizeEmailGuideState(existingMeta.email_guide);
    const patched = applyEmailGuidePatch(current, body);

    if (!patched.ok || !patched.nextState) {
      return NextResponse.json({ success: false, error: patched.error || 'Invalid patch.' }, { status: 400 });
    }

    // Merge ONLY email_guide into user_metadata so voice_guide and other keys stay untouched
    const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...existingMeta,
        email_guide: patched.nextState,
      },
    });

    if (updateError) {
      return NextResponse.json(
        { success: false, error: updateError.message || 'Failed to save guide state.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, state: patched.nextState });
  } catch (error) {
    return safeApiError(error, {
      service: 'email-guide',
      action: 'patch_guide_state',
      fallbackMessage: 'Failed to update email guide state.',
      request,
    });
  }
}
