import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  isAllowedGoogleSheetHost,
  isGoogleHtmlSignInResponse,
  parseCsvTextToTable,
  parseGoogleSheetsExportUrl,
} from '@/lib/email/lead-importer';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { MAX_IMPORT_FILE_BYTES } from '@/lib/email/file-validator';
import { readTextWithLimit } from '@/lib/email/read-limited';
import { guessMapping } from '@/lib/leads/lead-rows';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

const ACCESS_DENIED_MESSAGE =
  "Google denied access to this sheet. Open the sheet → click Share → change General access from 'Restricted' to 'Anyone with the link' (Viewer), then load it again.";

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

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'leads_import_sheet',
      limit: 10,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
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

    let table: ReturnType<typeof parseCsvTextToTable>;
    try {
      table = parseCsvTextToTable(fetched.csvText);
    } catch (e: any) {
      // too many rows or columns: the message says which, and what to do
      return NextResponse.json({ success: false, error: e?.message || "This sheet couldn't be read." }, { status: 422 });
    }
    if (table.headers.length === 0 || table.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Google Sheet appears to be empty or has no data rows.' },
        { status: 422 }
      );
    }

    // A sheet with no email or phone header is sent back too: the person says which column it is.
    const hasEmailColumn = Object.values(guessMapping(table.headers, table.rows)).includes('email');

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
