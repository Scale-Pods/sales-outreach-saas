import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { emailLlmFetch } from '@/lib/email/ai-budget';

export const dynamic = 'force-dynamic';

type PolishMode = 'polish' | 'formalize' | 'elaborate' | 'shorten';

const MODE_INSTRUCTIONS: Record<PolishMode, string> = {
  polish: 'Fix grammar, spelling, and awkward phrasing so it reads crisp, natural, and executive-ready while keeping the same length.',
  formalize: 'Rewrite in a polished, respectful, professional B2B executive tone without sounding stiff or robotic.',
  elaborate: 'Expand slightly to make the value proposition and next step clearer while staying concise and scannable.',
  shorten: 'Make it punchier and shorter (2-3 crisp sentences max) without losing any key facts, dates, or links.',
};

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'unibox_polish',
      limit: 20,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: false });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const draftText = typeof body.draftText === 'string' ? body.draftText.trim() : '';
    const mode: PolishMode = ['polish', 'formalize', 'elaborate', 'shorten'].includes(body.mode)
      ? body.mode
      : 'polish';
    const threadKey = typeof body.threadKey === 'string' ? body.threadKey.trim() : '';

    let threadHint = '';
    if (threadKey) {
      const { data: msgCtx } = await supabase
        .from('messages')
        .select('subject, from_email')
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .order('received_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!msgCtx) {
        return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
      }
      threadHint = `Context: Replying to ${msgCtx.from_email || 'prospect'} on subject "${msgCtx.subject || ''}".`;
    }

    const featureGate = await requirePlanFeature(workspace.id, 'ai_reply_copilot');
    if (featureGate) return featureGate;

    if (draftText.length > 8000) {
      return NextResponse.json(
        { success: false, error: 'Draft is too long to polish (8,000 characters max).' },
        { status: 413 }
      );
    }

    if (!draftText) {
      return NextResponse.json(
        { success: false, error: 'draftText is required to polish a reply.' },
        { status: 400 }
      );
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: 'The writing assistant isn\'t set up yet. Please contact support.' },
        { status: 500 }
      );
    }

    const systemPrompt = `You are a B2B email copy editor for ScalePods.
Mode: ${mode.toUpperCase()} — ${MODE_INSTRUCTIONS[mode]}
Rules:
1. Preserve the user's exact intent, facts, numbers, dates, and URLs.
2. NEVER invent fake commitments, pricing, or bracketed placeholders like [Your Name] or [Company].
3. Return ONLY the rewritten email body text (no subject line, no markdown fences, no commentary).`;

    const userPrompt = `${threadHint ? `${threadHint}\n\n` : ''}Original draft:\n${draftText}`;
    const candidates = ['gpt-6-luna', 'gpt-4o-mini'] as const;

    let lastErr = '';
    for (let i = 0; i < candidates.length; i++) {
      const model = candidates[i];
      const isGpt6 = model.startsWith('gpt-6');
      const payload: Record<string, any> = {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };
      if (isGpt6) {
        payload.reasoning_effort = 'none';
        payload.max_completion_tokens = 500;
      } else {
        payload.temperature = 0.2;
        payload.max_tokens = 500;
      }

      const res = await emailLlmFetch({ feature: 'email.polish', workspaceId: workspace.id })('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const json = await res.json();
        const polishedText = String(json.choices?.[0]?.message?.content || '').trim();
        if (!polishedText) {
          return NextResponse.json({ success: false, error: 'Empty rewrite from AI' }, { status: 500 });
        }
        return NextResponse.json({
          success: true,
          polishedText,
          mode,
          model_used: model,
          tokens_used: {
            prompt: Number(json.usage?.prompt_tokens || 0),
            completion: Number(json.usage?.completion_tokens || 0),
            total: Number(json.usage?.total_tokens || 0),
          },
        });
      }

      lastErr = await res.text();
      if (res.status === 429 && lastErr.includes('ai_budget_reached')) {
        return NextResponse.json(
          { success: false, error: 'This workspace has used its AI budget for this month.' },
          { status: 429 }
        );
      }
      const isModelMissing =
        res.status === 404 || /model_not_found|does not exist|not found/i.test(lastErr);
      if (!isModelMissing || i === candidates.length - 1) {
        return NextResponse.json(
          { success: false, error: `OpenAI polish failed (${res.status}): ${lastErr.slice(0, 160)}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({ success: false, error: lastErr || 'Polish failed' }, { status: 500 });
  } catch (err: any) {
    console.error('POST /api/unibox/polish error:', err);
    return safeApiError(err, { service: 'unibox:polish', action: 'handler_error', fallbackMessage: 'Failed polishing reply', request });
  }
}
