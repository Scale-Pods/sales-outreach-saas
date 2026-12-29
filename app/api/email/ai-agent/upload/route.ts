import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import crypto from 'crypto';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { emailLlmFetch } from '@/lib/email/ai-budget';
import { classifyUpload, extractAttachmentText } from '@/lib/ai/attachments';
import { ATTACHMENT_TYPES_LABEL } from '@/lib/ai/attachment-types';

export const dynamic = 'force-dynamic';

// the host refuses a request body over 4.5 MB before it reaches this route
const MAX_FILE_BYTES = 4 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'ai_agent_upload',
      limit: 15,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user);
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    let sessionId = typeof formData.get('sessionId') === 'string' ? String(formData.get('sessionId')).trim() : '';

    if (!file) {
      return NextResponse.json({ success: false, error: 'File is required' }, { status: 400 });
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ success: false, error: 'That file is over the 4 MB limit.' }, { status: 400 });
    }

    const accepted = classifyUpload(file.type, file.name);
    if (!accepted) {
      return NextResponse.json(
        { success: false, error: `That file type can't be read. Supported: ${ATTACHMENT_TYPES_LABEL}.` },
        { status: 400 }
      );
    }
    const { kind, format } = accepted;

    // Verify or initialize user+workspace session
    if (sessionId) {
      const { data: existingSession } = await supabase
        .from('ai_agent_sessions')
        .select('id')
        .eq('id', sessionId)
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!existingSession) sessionId = '';
    }

    if (!sessionId) {
      const { data: createdSession, error: sessErr } = await supabase
        .from('ai_agent_sessions')
        .insert({
          workspace_id: workspace.id,
          user_id: user.id,
          title: `Upload: ${file.name.slice(0, 48)}`,
          expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
        })
        .select('id')
        .single();
      if (sessErr || !createdSession) {
        return safeApiError(sessErr, { service: 'ai-agent:upload', action: 'handler_error', fallbackMessage: 'Session creation failed', request });
      }
      sessionId = createdSession.id;
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const documentText = kind === 'document' ? await extractAttachmentText(format, bytes) : null;
    if (kind === 'document' && !documentText) {
      return NextResponse.json(
        { success: false, error: 'No text could be read from that file. If it is a scan or a picture, attach a screenshot instead.' },
        { status: 400 }
      );
    }
    // PDF, Word and Excel are kept as their text: the bucket takes only a few types
    const asText = format === 'pdf' || format === 'docx' || format === 'xlsx';

    const fileId = crypto.randomUUID();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${workspace.id}/${sessionId}/${fileId}_${safeName}${asText ? '.txt' : ''}`;
    const mimeType = accepted.storageMime;

    const admin = createAdminClient();
    const { error: uploadErr } = await admin.storage
      .from('ai-agent-uploads')
      .upload(storagePath, asText ? Buffer.from(documentText!, 'utf8') : bytes, {
        contentType: mimeType,
        upsert: false,
      });

    if (uploadErr) {
      console.error('[ai-agent] upload failed:', uploadErr.message);
      return NextResponse.json({ success: false, error: 'The file could not be uploaded. Please try again.' }, { status: 500 });
    }

    let extractedText: string | null = null;
    if (kind === 'document') {
      extractedText = documentText;
    } else if (kind === 'audio' && process.env.OPENAI_API_KEY) {
      try {
        const oaiForm = new FormData();
        oaiForm.append('file', new Blob([bytes], { type: mimeType }), safeName);
        oaiForm.append('model', 'whisper-1');
        const trRes = await emailLlmFetch({ feature: 'email.transcribe', workspaceId: workspace.id })('https://api.openai.com/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
          body: oaiForm,
        });
        if (trRes.ok) {
          const trJson = await trRes.json();
          if (trJson.text) extractedText = String(trJson.text).trim();
        }
      } catch (audioErr) {
        console.warn('[ai-agent/upload] Audio transcription failed:', audioErr);
      }
    }

    const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
    const { data: uploadRow, error: dbErr } = await supabase
      .from('ai_agent_uploads')
      .insert({
        id: fileId,
        workspace_id: workspace.id,
        session_id: sessionId,
        user_id: user.id,
        file_name: file.name,
        mime_type: mimeType,
        file_size: file.size,
        kind,
        storage_path: storagePath,
        extracted_text: extractedText,
        expires_at: expiresAt,
      })
      .select('id, session_id, file_name, mime_type, file_size, kind, storage_path, extracted_text, created_at, expires_at')
      .single();

    if (dbErr || !uploadRow) {
      await admin.storage.from('ai-agent-uploads').remove([storagePath]).catch(() => {});
      return safeApiError(dbErr, { service: 'ai-agent:upload', action: 'handler_error', fallbackMessage: 'Failed saving upload record', request });
    }

    const { data: signedData } = await admin.storage
      .from('ai-agent-uploads')
      .createSignedUrl(storagePath, 900);

    return NextResponse.json({
      success: true,
      sessionId,
      upload: {
        ...uploadRow,
        signed_url: signedData?.signedUrl || null,
      },
    });
  } catch (err: any) {
    console.error('POST /api/ai-agent/upload error:', err);
    return safeApiError(err, { service: 'ai-agent:upload', action: 'handler_error', fallbackMessage: 'Upload failed', request });
  }
}
