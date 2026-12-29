import { gatherAttachments, type StoredUpload } from '@/lib/ai/chat-attachments';
import { publicMessage } from '@/lib/email/public-message';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  getWorkspaceRole,
  handleWorkspaceError,
  type WorkspaceRole,
} from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { safeApiError } from '@/lib/email/security';
import { CreditSystemUnavailableError } from '@/lib/ai/core/credits';
import {
  FreeChatLimitReachedError,
  runUnifiedAiTurn,
  type UnifiedSseEvent,
} from '@/lib/ai/core/router';
import '@/lib/ai/plugins';
import { businessProfileFrom, profileForAssistant } from '@/lib/ai/business-profile';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'email_ai_chat_unified',
      limit: 25,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const userRole: WorkspaceRole = await getWorkspaceRole(supabase, workspace, user.id).catch(
      () => 'member' as WorkspaceRole
    );

    const body = await request.json();
    const badInput = inputError(body, { limits: { message: 10_000 } });
    if (badInput) return badInput;
    const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
    const attachmentIds: string[] = Array.isArray(body.attachmentIds)
      ? body.attachmentIds.filter((x: unknown) => typeof x === 'string' && x.trim())
      : [];
    let sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : null;
    const pageContext = body.pageContext && typeof body.pageContext === 'object' ? body.pageContext : undefined;
    const confirmMetered = body.confirmMetered === true;
    const preferredModel = typeof body.preferredModel === 'string' ? body.preferredModel : null;
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : null;

    if (!rawMessage && attachmentIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Message or attachment is required' },
        { status: 400 }
      );
    }

    const message = rawMessage || 'Please analyze the attached file or image.';
    const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();

    if (sessionId) {
      const { data: existingSession } = await supabase
        .from('ai_agent_sessions')
        .select('id')
        .eq('id', sessionId)
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!existingSession) sessionId = null;
    }

    if (!sessionId) {
      const title = message.slice(0, 60) + (message.length > 60 ? '...' : '');
      const { data: createdSession, error: sErr } = await supabase
        .from('ai_agent_sessions')
        .insert({
          workspace_id: workspace.id,
          user_id: user.id,
          title,
          expires_at: expiresAt,
        })
        .select('id')
        .single();
      if (sErr || !createdSession) {
        return safeApiError(sErr, {
          service: 'ai:chat',
          action: 'create_session',
          fallbackMessage: 'Failed creating chat session',
          request,
        });
      }
      sessionId = createdSession.id;
    } else {
      await supabase
        .from('ai_agent_sessions')
        .update({ updated_at: new Date().toISOString(), expires_at: expiresAt })
        .eq('id', sessionId)
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id);
    }

    const admin = createAdminClient();
    const uploadColumns = 'id, file_name, mime_type, file_size, kind, storage_path, extracted_text';

    let uploads: StoredUpload[] = [];
    if (attachmentIds.length > 0) {
      const { data: upRows } = await supabase
        .from('ai_agent_uploads')
        .select(uploadColumns)
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .in('id', attachmentIds);
      uploads = (upRows || []) as StoredUpload[];

      if (uploads.length > 0) {
        await supabase
          .from('ai_agent_uploads')
          .update({ session_id: sessionId })
          .eq('workspace_id', workspace.id)
          .eq('user_id', user.id)
          .in('id', uploads.map((u) => u.id));
      }
    }
    const current = await gatherAttachments(admin, workspace.id, uploads);
    const attachmentMeta = current.meta;
    const attachmentKinds = current.kinds;
    // a file that was sent but can't be found is said out loud, never silently left out
    const documentBlocks = [...current.documentBlocks];
    if (attachmentIds.length > uploads.length) {
      documentBlocks.push('\n[A file they attached could not be opened. Tell them, and ask them to attach it again.]');
    }

    // the newest messages of this chat, oldest first
    const { data: newestMsgs } = await supabase
      .from('ai_agent_messages')
      .select('role, content, attachments, progress_steps')
      .eq('session_id', sessionId)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(12);
    const priorMsgs = (newestMsgs || []).reverse() as Array<{
      role: 'user' | 'assistant';
      content: string;
      attachments?: Array<{ id?: string }> | null;
      progress_steps?: string[] | null;
    }>;

    const history: Array<{ role: 'user' | 'assistant'; content: string; images?: typeof current.images }> = priorMsgs.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    // "and the second row?": the last file sent in this chat stays in view for a few turns
    if (uploads.length === 0) {
      const userTurns = priorMsgs.map((m, i) => ({ m, i })).filter((x) => x.m.role === 'user').slice(-3).reverse();
      const withFiles = userTurns.find((x) => (x.m.attachments || []).length > 0);
      const ids = (withFiles?.m.attachments || []).map((a) => a.id).filter((x): x is string => Boolean(x));
      if (withFiles && ids.length > 0) {
        const { data: earlierRows } = await supabase
          .from('ai_agent_uploads')
          .select(uploadColumns)
          .eq('workspace_id', workspace.id)
          .eq('user_id', user.id)
          .in('id', ids);
        const earlier = await gatherAttachments(admin, workspace.id, (earlierRows || []) as StoredUpload[]);
        history[withFiles.i] = {
          role: 'user',
          content: `${withFiles.m.content}${earlier.documentBlocks.join('\n')}`,
          images: earlier.images.length ? earlier.images : undefined,
        };
      }
    }
    // a follow-up to a check of their own data ("and Priya?") keeps the tools that read it
    const lastAnswer = [...priorMsgs].reverse().find((m) => m.role === 'assistant');
    // the same goes for a follow-up about a screenshot or file sent a moment ago
    const followsLiveCheck =
      history.some((h) => h.images || h.content.includes('[ATTACHED ')) ||
      (lastAnswer?.progress_steps || []).some((step) => !/help center|navigation|destination|^Blocked/i.test(String(step)));

    const { data: userMsg, error: uErr } = await supabase
      .from('ai_agent_messages')
      .insert({
        session_id: sessionId,
        workspace_id: workspace.id,
        role: 'user',
        content: message,
        attachments: attachmentMeta,
      })
      .select('*')
      .single();

    if (uErr || !userMsg) {
      return safeApiError(uErr, {
        service: 'ai:chat',
        action: 'save_user_message',
        fallbackMessage: 'Failed saving prompt message',
        request,
      });
    }

    const acceptHeader = request.headers.get('accept') || '';
    const wantsStream =
      body.stream === true ||
      (body.stream !== false && acceptHeader.includes('text/event-stream'));

    // the one business profile, so copy for either channel starts from the same facts
    const [{ data: profileRow }, { data: memoryRow }] = await Promise.all([
      admin.from('workspace_ai_settings').select('company_name, offer_summary, tone_guidelines, booking_link').eq('workspace_id', workspace.id).maybeSingle(),
      admin.from('workspace_ai_memory').select('business_description, guidance_rules, icps, case_studies').eq('workspace_id', workspace.id).maybeSingle(),
    ]);
    const businessContext = profileForAssistant(businessProfileFrom(profileRow, memoryRow), memoryRow);

    const persistAssistantMessage = async (turnRes: Awaited<ReturnType<typeof runUnifiedAiTurn>>) => {
      const legacySources = turnRes.sources.map((s) => ({
        title: s.title,
        url: s.url || (s.slug ? `/help/${s.slug}` : '/dashboard/email'),
        type: s.type === 'help_article' ? 'help_article' : 'live_data',
      }));

      const { data: assistantMsg, error: aErr } = await supabase
        .from('ai_agent_messages')
        .insert({
          session_id: sessionId,
          workspace_id: workspace.id,
          role: 'assistant',
          content: turnRes.content,
          sources: legacySources,
          follow_up_suggestions: turnRes.suggestedNextSteps,
          pending_action: turnRes.pendingAction,
          pending_actions: turnRes.pendingActions,
          action_status: turnRes.pendingActions.length > 0 ? 'pending' : null,
          action_statuses: turnRes.pendingActions.map(() => 'pending'),
          model_used: turnRes.modelUsed,
          tokens_used: {
            prompt: turnRes.usage.tokens.input,
            completion: turnRes.usage.tokens.output,
            total: turnRes.usage.tokens.input + turnRes.usage.tokens.output,
          },
          progress_steps: turnRes.progressSteps,
        })
        .select('*')
        .single();

      return { assistantMsg, error: aErr, legacySources };
    };

    if (!wantsStream) {
      const turnRes = await runUnifiedAiTurn({
        businessContext,
        workspaceId: workspace.id,
        userId: user.id,
        userRole,
        message,
        history,
        followsLiveCheck,
        preferredModel,
        pageContext,
        images: current.images,
        documentBlocks,
        attachmentKinds,
        confirmMetered,
        idempotencyKey,
        messageId: userMsg.id,
        conversationId: sessionId,
        signal: request.signal,
      });

      const { assistantMsg, error: aErr } = await persistAssistantMessage(turnRes);
      if (aErr) {
        return safeApiError(aErr, {
          service: 'ai:chat',
          action: 'save_assistant_message',
          fallbackMessage: 'Failed saving assistant response',
          request,
        });
      }

      return NextResponse.json({
        success: true,
        sessionId,
        tier: turnRes.tier,
        model_used: turnRes.modelUsed,
        provider: turnRes.provider,
        content: turnRes.content,
        sources: turnRes.sources,
        navActions: turnRes.navActions,
        suggestedNextSteps: turnRes.suggestedNextSteps,
        follow_up_suggestions: turnRes.suggestedNextSteps,
        upgradeAction: turnRes.upgradeAction,
        lowCreditNotice: turnRes.lowCreditNotice,
        usage: turnRes.usage,
        pending_action: turnRes.pendingAction,
        pending_actions: turnRes.pendingActions,
        userMessage: { ...userMsg, attachments: attachmentMeta },
        assistantMessage: {
          ...assistantMsg,
          provider: turnRes.provider,
          active_model: turnRes.modelUsed,
        },
      });
    }

    const encoder = new TextEncoder();
    const abortController = new AbortController();
    request.signal?.addEventListener('abort', () => abortController.abort());

    const stream = new ReadableStream({
      async start(controller) {
        const emit = (ev: UnifiedSseEvent) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
          } catch {
            // Stream closed
          }
        };

        try {
          const turnRes = await runUnifiedAiTurn({
            businessContext,
            workspaceId: workspace.id,
            userId: user.id,
            userRole,
            message,
            history,
            followsLiveCheck,
            preferredModel,
            pageContext,
            images: current.images,
            documentBlocks,
            attachmentKinds,
            confirmMetered,
            idempotencyKey,
            messageId: userMsg.id,
            conversationId: sessionId,
            signal: abortController.signal,
            // the catch below sends the error, in plain words
            onEvent: (ev) => {
              if (ev.type !== 'error') emit(ev);
            },
          });

          const { assistantMsg, error: aErr } = await persistAssistantMessage(turnRes);
          if (aErr || !assistantMsg) {
            emit({
              type: 'error',
              code: 'PERSIST_FAILED',
              message: 'The answer could not be saved. Please try again.',
            });
          } else {
            emit({
              type: 'done',
              sessionId: sessionId!,
              messageId: assistantMsg.id,
              tier: turnRes.tier,
              model_used: turnRes.modelUsed,
              provider: turnRes.provider,
              content: turnRes.content,
              sources: turnRes.sources,
              navActions: turnRes.navActions,
              suggestedNextSteps: turnRes.suggestedNextSteps,
              follow_up_suggestions: turnRes.suggestedNextSteps,
              upgradeAction: turnRes.upgradeAction,
              pending_action: turnRes.pendingAction,
              pending_actions: turnRes.pendingActions,
              lowCreditNotice: turnRes.lowCreditNotice,
              blockedMeteredTools: turnRes.blockedMeteredTools,
              usage: turnRes.usage,
              progress_steps: turnRes.progressSteps,
            });
          }
        } catch (err: any) {
          if (!abortController.signal.aborted) {
            const fallback = 'The assistant could not finish. Please try again.';
            emit({
              type: 'error',
              code: err?.code || 'AI_ROUTER_ERROR',
              // a model provider's own error text is not for the sidebar
              message: /^(OpenAI|Anthropic|Neither)\b/.test(String(err?.message || '')) ? fallback : publicMessage(err, fallback),
            });
          }
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }
      },
      cancel() {
        abortController.abort();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Session-Id': sessionId || '',
      },
    });
  } catch (err: any) {
    if (err instanceof CreditSystemUnavailableError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status }
      );
    }
    if (err instanceof FreeChatLimitReachedError) {
      return NextResponse.json(
        {
          success: false,
          code: err.code,
          error: publicMessage(err, 'The assistant could not finish. Please try again.'),
          used_today: err.usedToday,
          daily_limit: err.dailyLimit,
          reset_at: err.resetAt,
        },
        { status: err.status }
      );
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'ai:chat',
      action: 'handler_error',
      fallbackMessage: 'ScalePods AI failed',
      request,
    });
  }
}
