import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import zlib from 'node:zlib';
import { extractDocxText } from '@/lib/email/docx-text';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_KB_FILES_PER_AGENT = 5;
const MAX_KB_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
// Retrieval sends only the relevant passages per reply, so documents can be longer.
const MAX_KB_CHARS = 120_000;

/** Full PDF text via pdf.js (unpdf); keeps page breaks as paragraph breaks. */
async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const { extractText } = await import('unpdf');
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: false });
    const joined = (text || []).map((page) => page.replace(/[ \t]+\n/g, '\n').trim()).join('\n\n').trim();
    if (joined.length >= 20) return joined;
  } catch (err: any) {
    console.warn('[kb] unpdf extraction failed, using fallback:', err?.message || err);
  }
  return extractPdfTextLightweight(buffer);
}

function normalizeKbText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Lightweight zero-dependency PDF text extractor handling uncompressed and FlateDecode streams.
 */
function extractPdfTextLightweight(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const chunks: string[] = [];

  // Extract text operators from a decoded PDF content stream
  const extractFromStream = (content: string) => {
    const tjMatches = content.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g) || [];
    for (const m of tjMatches) {
      const inner = m.replace(/\)\s*Tj$/, '').slice(1);
      chunks.push(inner.replace(/\\([()\\])/g, '$1'));
    }
    const arrayMatches = content.match(/\[(.*?)\]\s*TJ/g) || [];
    for (const arr of arrayMatches) {
      const parts = arr.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
      const line = parts.map((p) => p.slice(1, -1).replace(/\\([()\\])/g, '$1')).join('');
      if (line) chunks.push(line);
    }
  };

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(streamBytes).toString('utf8');
      extractFromStream(inflated);
    } catch {
      extractFromStream(streamBytes.toString('utf8'));
    }
  }

  const joined = chunks.join(' ').replace(/\s+/g, ' ').trim();
  if (joined.length >= 20) return joined;

  // Fallback: extract printable ASCII runs if PDF uses non-standard encoding
  const asciiRuns = raw.match(/[A-Za-z0-9.,;:!?'"$%/@()\- ]{8,}/g) || [];
  return asciiRuns
    .filter((s) => !/^(endobj|endstream|stream|xref|trailer|obj)$/i.test(s.trim()))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const agentId = (await context.params).id;

    // Verify agent ownership
    const { data: agent } = await supabase
      .from('workspace_agents')
      .select('id')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!agent) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const { count: existingCount } = await supabase
      .from('agent_knowledge_files')
      .select('id', { count: 'exact', head: true })
      .eq('agent_id', agentId)
      .eq('workspace_id', workspace.id);

    if ((existingCount || 0) >= MAX_KB_FILES_PER_AGENT) {
      return NextResponse.json(
        {
          success: false,
          error: `Maximum ${MAX_KB_FILES_PER_AGENT} knowledge base documents allowed per agent.`,
        },
        { status: 400 }
      );
    }

    const contentType = request.headers.get('content-type') || '';
    let filename = 'knowledge-note.txt';
    let mimeType = 'text/plain';
    let sizeBytes = 0;
    let extractedText = '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      if (!file || !(file instanceof File)) {
        return NextResponse.json({ success: false, error: 'File is required' }, { status: 400 });
      }
      if (file.size > MAX_KB_FILE_BYTES) {
        return NextResponse.json(
          { success: false, error: 'Knowledge file exceeds 2 MB limit.' },
          { status: 400 }
        );
      }
      filename = file.name || 'document.txt';
      mimeType = file.type || 'text/plain';
      sizeBytes = file.size;

      const ext = filename.split('.').pop()?.toLowerCase() || '';
      if (!['txt', 'md', 'csv', 'pdf', 'docx'].includes(ext)) {
        return NextResponse.json(
          { success: false, error: 'Only .txt, .md, .csv, .pdf and .docx (Word) files are supported. For an older .doc file, save it as .docx first.' },
          { status: 400 }
        );
      }

      const buf = Buffer.from(await file.arrayBuffer());
      if (ext === 'pdf' || mimeType === 'application/pdf') {
        extractedText = await extractPdfText(buf);
      } else if (ext === 'docx') {
        extractedText = extractDocxText(buf);
        if (!extractedText) {
          return NextResponse.json(
            { success: false, error: "We couldn't read text from this Word file. Try saving it again as .docx, or upload it as PDF." },
            { status: 400 }
          );
        }
      } else {
        extractedText = buf.toString('utf8');
      }
    } else {
      const raw = await request.text();
      if (raw.length > 1_000_000) {
        return NextResponse.json({ success: false, error: 'Pasted text is too large (max about 1 MB).' }, { status: 413 });
      }
      let body: any = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
      }
      filename =
        typeof body.filename === 'string' && body.filename.trim()
          ? body.filename.trim()
          : 'pasted-knowledge.md';
      mimeType = 'text/markdown';
      extractedText = typeof body.content === 'string' ? body.content : '';
      sizeBytes = Buffer.byteLength(extractedText, 'utf8');
    }

    const normalized = normalizeKbText(extractedText);
    const truncated = normalized.length > MAX_KB_CHARS;
    const cleanText = normalized.slice(0, MAX_KB_CHARS);
    if (!cleanText) {
      return NextResponse.json(
        { success: false, error: 'Could not extract readable text from the knowledge source.' },
        { status: 400 }
      );
    }

    const { data: inserted, error } = await supabase
      .from('agent_knowledge_files')
      .insert({
        workspace_id: workspace.id,
        agent_id: agentId,
        filename,
        mime_type: mimeType,
        size_bytes: sizeBytes,
        extracted_text: cleanText,
      })
      .select('id, filename, mime_type, size_bytes, extracted_text, created_at')
      .single();

    if (error) {
      return safeApiError(error, { service: 'agents:[id]:knowledge', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json(
      {
        success: true,
        file: {
          id: inserted.id,
          filename: inserted.filename,
          mime_type: inserted.mime_type,
          size_bytes: inserted.size_bytes,
          char_count: inserted.extracted_text.length,
          preview: inserted.extracted_text.slice(0, 180),
          created_at: inserted.created_at,
        },
        truncated,
        ...(truncated
          ? { warning: `Only the first ${MAX_KB_CHARS.toLocaleString('en-US')} characters were kept. Split the document to keep the rest.` }
          : {}),
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error('POST /api/agents/[id]/knowledge error:', err);
    return safeApiError(err, { service: 'agents:[id]:knowledge', action: 'handler_error', fallbackMessage: 'Failed uploading knowledge', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const agentId = (await context.params).id;
    const fileId = request.nextUrl.searchParams.get('fileId');

    if (!fileId) {
      return NextResponse.json({ success: false, error: 'fileId is required' }, { status: 400 });
    }

    const { error } = await supabase
      .from('agent_knowledge_files')
      .delete()
      .eq('id', fileId)
      .eq('agent_id', agentId)
      .eq('workspace_id', workspace.id);

    if (error) {
      return safeApiError(error, { service: 'agents:[id]:knowledge', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/agents/[id]/knowledge error:', err);
    return safeApiError(err, { service: 'agents:[id]:knowledge', action: 'handler_error', fallbackMessage: 'Failed deleting knowledge file', request });
  }
}
