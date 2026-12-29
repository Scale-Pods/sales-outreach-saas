import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { pollApolloPhoneResult } from '@/lib/lead-gen/adapters/apollo';
import { resolveLeadGenApiKey } from '@/lib/lead-gen/keys';
import { chargeWorkspaceCredits } from '@/lib/credits/charge';
import { leadRevealCredits } from '@/lib/lead-gen/credit-charge';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { addStoredPhone } from '@/lib/lead-gen/stored-contacts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PollPhoneSchema = z.object({
  requestId: z.string().trim().min(1).max(120),
});

export async function POST(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL !== 'true') {
    return NextResponse.json({ ok: false, error: 'Feature disabled' }, { status: 404 });
  }

  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 16 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = PollPhoneSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid poll-phone request' }, { status: 400 });
    }

    const apolloKey = resolveLeadGenApiKey('apollo');
    if (!apolloKey) {
      return NextResponse.json({ ok: false, error: 'Missing APOLLO_API_KEY' }, { status: 400 });
    }

    const res = await pollApolloPhoneResult({
      requestId: parsed.data.requestId,
      apiKey: apolloKey,
      maxPolls: 1,
      pollDelayMs: 0,
    });

    // A phone that arrives late is still a reveal. Keyed by Apollo's request, so checking
    // again never charges twice.
    let creditsCharged = 0;
    if (res.status === 'completed' && res.phone) {
      const credits = leadRevealCredits({ source_provider: 'apollo', enriched_by: 'apollo', phone: res.phone });
      const charge = await chargeWorkspaceCredits({
        workspaceId: workspace.id,
        userId: user.id,
        feature: 'leads.enrich',
        credits,
        idempotencyKey: `leads.phone:${parsed.data.requestId}`,
        allowPartial: true,
      });
      creditsCharged = charge.charged;
      await addStoredPhone(createAdminClient(), workspace.id, parsed.data.requestId, res.phone);
    }

    return NextResponse.json({
      ok: true,
      creditsCharged,
      status: res.status,
      phone: res.phone,
      phone_numbers: res.phoneNumbers,
      company_phone: res.companyPhone,
      error: res.error || null,
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'lead_gen',
      action: 'poll_phone',
      fallbackMessage: 'Failed to poll Apollo phone status',
      request,
    });
  }
}
