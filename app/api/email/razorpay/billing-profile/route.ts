import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { isWorkspaceOwner, enforceBillingRateLimit } from '@/lib/email/billing/security';
import { isValidGstin } from '@/lib/email/billing/invoices';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordAuditLog } from '@/lib/email/audit-log';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const [profileRes, invoicesRes] = await Promise.all([
      admin
        .from('workspace_billing_profiles')
        .select('*')
        .eq('workspace_id', workspace.id)
        .maybeSingle(),
      admin
        .from('workspace_invoices')
        .select('*')
        .eq('workspace_id', workspace.id)
        .order('issued_at', { ascending: false })
        .limit(25),
    ]);

    return NextResponse.json({
      success: true,
      billing_profile: profileRes.data || {
        workspace_id: workspace.id,
        legal_name: '',
        gstin: '',
        billing_address: '',
        billing_state: 'KA',
        billing_country: 'IN',
        billing_email: user.email || '',
        credit_balance_paise: 0,
      },
      invoices: invoicesRes.data || [],
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/billing-profile GET] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to load billing details and invoices.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!isWorkspaceOwner(workspace, user.id)) {
      return NextResponse.json(
        { success: false, error: 'Only the workspace owner can update billing details and GSTIN.' },
        { status: 403 }
      );
    }

    const rateLimited = await enforceBillingRateLimit('rzp_billing_profile', workspace.id, request);
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const legalName = String(body.legal_name || '').trim().slice(0, 140);
    const rawGstin = String(body.gstin || '').trim().toUpperCase();
    const billingAddress = String(body.billing_address || '').trim().slice(0, 300);
    const billingState = String(body.billing_state || '').trim().slice(0, 60);
    const billingCountry = (String(body.billing_country || 'IN').trim().toUpperCase() || 'IN').slice(0, 10);
    const billingEmail = String(body.billing_email || user.email || '').trim().slice(0, 160);

    if (rawGstin && !isValidGstin(rawGstin)) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_GSTIN',
          error: 'Invalid Indian GSTIN format. Expected 15 characters like 29ABCDE1234F1Z5.',
        },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: saved, error } = await admin
      .from('workspace_billing_profiles')
      .upsert(
        {
          workspace_id: workspace.id,
          legal_name: legalName || null,
          gstin: rawGstin || null,
          billing_address: billingAddress || null,
          billing_state: billingState || null,
          billing_country: billingCountry,
          billing_email: billingEmail || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'workspace_id' }
      )
      .select('*')
      .single();

    if (error) {
      console.error('[razorpay/billing-profile POST] DB error:', error);
      return NextResponse.json(
        { success: false, error: 'Unable to save billing profile.' },
        { status: 500 }
      );
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'billing.profile_updated',
      resourceType: 'workspace_billing_profile',
      resourceId: workspace.id,
      request,
      metadata: {
        has_gstin: Boolean(rawGstin),
        billing_state: billingState || null,
        billing_country: billingCountry,
      },
    });

    return NextResponse.json({
      success: true,
      billing_profile: saved,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/billing-profile POST] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to save billing profile right now.' },
      { status: 500 }
    );
  }
}
