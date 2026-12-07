import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { renderGstInvoiceHtml } from '@/lib/email/billing/invoices';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params;
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const [{ data: invoice }, { data: billingProfile }] = await Promise.all([
      admin
        .from('workspace_invoices')
        .select('*')
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .maybeSingle(),
      admin
        .from('workspace_billing_profiles')
        .select('*')
        .eq('workspace_id', workspace.id)
        .maybeSingle(),
    ]);

    if (!invoice) {
      return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 });
    }

    const html = renderGstInvoiceHtml(invoice, billingProfile, workspace.name || 'Workspace');
    const safeFilename = String(invoice.invoice_number || 'invoice').replace(/[^a-zA-Z0-9_-]/g, '');

    return new NextResponse(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `inline; filename="${safeFilename}.html"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/invoices/download] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to render invoice document.' },
      { status: 500 }
    );
  }
}
