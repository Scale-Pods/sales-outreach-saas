import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { MAX_IMPORT_FILE_BYTES } from '@/lib/email/file-validator';
import { parseLeadImportFile } from '@/lib/email/lead-importer';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'leads_parse_file',
      limit: 10,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const formData = await request.formData();
    const file = formData.get('file');
    if (!file || typeof (file as any).arrayBuffer !== 'function') {
      return NextResponse.json(
        { success: false, error: 'No spreadsheet file uploaded.' },
        { status: 400 }
      );
    }

    const uploadedFile = file as File;
    const VERCEL_SAFE_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (Vercel Hobby 4.5 MB limit)
    if (uploadedFile.size > VERCEL_SAFE_UPLOAD_BYTES || uploadedFile.size > MAX_IMPORT_FILE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error:
            'File exceeds the 4 MB serverless upload limit. Split the file or import CSV/TSV/JSON via chunked batches.',
        },
        { status: 413 }
      );
    }

    const buffer = await uploadedFile.arrayBuffer();
    const parsed = await parseLeadImportFile({
      buffer,
      filename: uploadedFile.name || 'upload.csv',
      mimeType: uploadedFile.type || undefined,
    });

    return NextResponse.json({
      success: true,
      filename: uploadedFile.name,
      detectedFormat: parsed.detectedFormat,
      fileSizeBytes: parsed.fileSizeBytes,
      rowCount: parsed.rowCount,
      headers: parsed.headers,
      rows: parsed.rows,
      previewRows: parsed.rows.slice(0, 5),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unsupported or invalid lead file' },
      { status: 400 }
    );
  }
}
