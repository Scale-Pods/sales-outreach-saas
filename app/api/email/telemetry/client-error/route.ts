import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson } from '@/lib/email/security';
import { recordOpsErrorEvent } from '@/lib/email/ops-telemetry';

export const dynamic = 'force-dynamic';

const ClientErrorSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  route: z.string().trim().max(300).optional(),
  errorCode: z.string().trim().max(100).optional(),
  componentStack: z.string().max(1500).optional(),
  correlationId: z.string().trim().max(100).optional(),
  boundary: z.string().trim().max(100).optional(),
  stack: z.string().max(2000).optional(),
  staleBuild: z.boolean().optional(),
  buildId: z.string().trim().max(60).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = enforceRateLimit({
      namespace: 'client_error_telemetry',
      limit: 20,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user, request);

    const parsed = await readBoundedJson(request, {
      schema: ClientErrorSchema,
      maxBytes: 16 * 1024,
    });
    if (!parsed.ok) return parsed.response;

    const body = parsed.data;
    await recordOpsErrorEvent({
      workspaceId: workspace.id,
      userId: user.id,
      source: 'client',
      route: body.route || null,
      statusCode: 500,
      errorCode: body.errorCode || 'CLIENT_RENDER_ERROR',
      message: body.message,
      correlationId: body.correlationId || null,
      metadata: {
        boundary: body.boundary || 'client_boundary',
        component_stack: body.componentStack ? body.componentStack.slice(0, 1200) : null,
        stack: body.stack ? body.stack.slice(0, 1500) : null,
        stale_build: body.staleBuild ?? null,
        build_id: body.buildId ?? null,
      },
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return NextResponse.json({ success: false, error: 'Telemetry capture failed' }, { status: 500 });
  }
}
