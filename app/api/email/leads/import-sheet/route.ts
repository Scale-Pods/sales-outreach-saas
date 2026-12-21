import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  isAllowedGoogleSheetHost,
  isGoogleHtmlSignInResponse,
  parseCsvTextToTable,
  parseGoogleSheetsExportUrl,
} from '@/lib/email/lead-importer';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { MAX_IMPORT_FILE_BYTES } from '@/lib/email/file-validator';
import { readTextWithLimit } from '@/lib/email/read-limited';

export const dynamic = 'force-dynamic';

const ACCESS_DENIED_MESSAGE =
  "Google denied access to this sheet. Open the sheet → click Share → change General access from 'Restricted' to 'Anyone with the link' (Viewer), then click Load Sheet again.";

async function fetchGoogleSheetCsvWithSafeRedirects(initialUrl: string): Promise<
  | { ok: true; csvText: string }
  | { ok: false; status: number; error: string }
> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
      headers: {
        Accept: 'text/csv,text/plain,*/*',
        'User-Agent': 'ScalePods-Outreach/1.0',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { ok: false, status: 400, error: 'Google Sheets returned an incomplete redirect.' };
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        return { ok: false, status: 400, error: 'Invalid redirect target from Google Sheets.' };
      }

      if (nextUrl.hostname.toLowerCase() === 'accounts.google.com') {
        return { ok: false, status: 422, error: ACCESS_DENIED_MESSAGE };
      }

      if (nextUrl.protocol !== 'https:' || !isAllowedGoogleSheetHost(nextUrl.hostname)) {
        return {
          ok: false,
          status: 400,
          error: `Blocked redirect to non-Google host (${nextUrl.hostname}).`,
        };
      }

      currentUrl = nextUrl.toString();
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 422, error: ACCESS_DENIED_MESSAGE };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: 400,
        error: `Could not fetch Google Sheet (HTTP ${res.status}). Ensure sharing is set to "Anyone with the link" (Viewer).`,
      };
    }

    const read = await readTextWithLimit(res, MAX_IMPORT_FILE_BYTES);
    if (!read.ok) {
      return {
        ok: false,
        status: 413,
        error: `This sheet is larger than ${Math.round(MAX_IMPORT_FILE_BYTES / 1024 / 1024)} MB. Split it into smaller sheets, or export it as a CSV file and upload that.`,
      };
    }
    const csvText = read.text;
    if (isGoogleHtmlSignInResponse(csvText)) {
      return { ok: false, status: 422, error: ACCESS_DENIED_MESSAGE };
    }

    return { ok: true, csvText };
  }

  return { ok: false, status: 400, error: 'Too many redirects while fetching Google Sheet.' };
}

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

    const fetched = await fetchGoogleSheetCsvWithSafeRedirects(parsed.exportUrl);
    if (!fetched.ok) {
      return NextResponse.json(
        { success: false, error: fetched.error },
        { status: fetched.status }
      );
    }

    const table = parseCsvTextToTable(fetched.csvText);
    if (table.headers.length === 0 || table.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Google Sheet appears to be empty or has no data rows.' },
        { status: 422 }
      );
    }

    const hasEmailColumn = table.headers.some((h) => /e-?mail/i.test(h));
    const hasPhoneColumn = table.headers.some((h) => /phone|mobile|whats ?app|cell/i.test(h));
    if (!hasEmailColumn && !hasPhoneColumn) {
      return NextResponse.json(
        {
          success: false,
          error:
            'No email or phone column header found in this sheet. Add an "email" or "phone" column header in row 1 and click Load Sheet again.',
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      success: true,
      headers: table.headers,
      rows: table.rows,
      previewRows: table.rows.slice(0, 5),
      totalRows: table.rows.length,
      hasEmailColumn,
    });
  } catch (err: any) {
    return safeApiError(err, {
      service: 'leads:import-sheet',
      action: 'handler_error',
      fallbackMessage: 'Failed importing Google Sheet',
      request,
    });
  }
}
