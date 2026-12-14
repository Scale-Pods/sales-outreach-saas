import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { llmFetch } from '@/lib/platform/llm-usage';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = enforceRateLimit({
      namespace: 'ai_agent_transcribe',
      limit: 15,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: 'OPENAI_API_KEY is required for voice transcription.' },
        { status: 500 }
      );
    }

    const formData = await request.formData();
    const audioFile = (formData.get('audio') || formData.get('file')) as File | null;
    if (!audioFile || audioFile.size === 0) {
      return NextResponse.json({ success: false, error: 'Audio recording is required' }, { status: 400 });
    }

    const oaiForm = new FormData();
    oaiForm.append('file', audioFile, audioFile.name || 'voice.webm');
    oaiForm.append('model', 'whisper-1');

    const res = await llmFetch({ feature: 'email.transcribe' })('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: oaiForm,
    });

    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { success: false, error: data?.error?.message || `Transcription failed (${res.status})` },
        { status: res.status }
      );
    }

    return NextResponse.json({
      success: true,
      text: String(data.text || '').trim(),
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'ai-agent:transcribe', action: 'handler_error', fallbackMessage: 'Voice transcription error', request });
  }
}
