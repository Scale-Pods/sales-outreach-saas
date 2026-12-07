import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { parseCsvTextToTable, parseGoogleSheetsExportUrl } from '@/lib/email/lead-importer';
import { enforceRateLimit } from '@/lib/email/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = enforceRateLimit({
      namespace: 'leads_import_sheet',
      limit: 10,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const body = await request.json();
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const parsed = parseGoogleSheetsExportUrl(rawUrl);

    if (!parsed.valid || !parsed.exportUrl) {
      return NextResponse.json(
        { success: false, error: parsed.error || 'Invalid Google Sheets URL' },
        { status: 400 }
      );
    }

    const res = await fetch(parsed.exportUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(12000),
      headers: { Accept: 'text/csv,text/plain,*/*' },
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          success: false,
          error: `Could not fetch Google Sheet (HTTP ${res.status}). Ensure sharing is set to "Anyone with the link can view".`,
        },
        { status: 400 }
      );
    }

    const csvText = await res.text();
    if (!csvText.trim() || csvText.trim().startsWith('<!DOCTYPE') || csvText.trim().startsWith('<html')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Google Sheet is private or requires sign-in. Set sharing to "Anyone with the link can view" and retry.',
        },
        { status: 400 }
      );
    }

    const table = parseCsvTextToTable(csvText);
    if (table.headers.length === 0 || table.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Google Sheet appears to be empty.' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      headers: table.headers,
      rows: table.rows,
      previewRows: table.rows.slice(0, 5),
      totalRows: table.rows.length,
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'leads:import-sheet', action: 'handler_error', fallbackMessage: 'Failed importing Google Sheet', request });
  }
}
