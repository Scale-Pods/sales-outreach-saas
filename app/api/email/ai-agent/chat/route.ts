import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { publicMessage } from '@/lib/email/public-message';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { AiAttachmentInput, AiStreamEvent, runAiOpsTurn } from '@/lib/email/ai-ops-agent';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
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
      namespace: 'ai_agent_chat',
      limit: 25,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const body = await request.json();
    const badInput = inputError(body, { limits: { message: 10_000 } });
    if (badInput) return badInput;
    const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
    const attachmentIds: string[] = Array.isArray(body.attachmentIds)
      ? body.attachmentIds.filter((x: any) => typeof x === 'string' && x.trim())
      : [];
    let sessionId = typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : null;
    const pageContext = body.pageContext && typeof body.pageContext === 'object' ? body.pageContext : undefined;

    if (!rawMessage && attachmentIds.length === 0) {
      return NextResponse.json({ success: false, error: 'Message or attachment is required' }, { status: 400 });
    }

    const message = rawMessage || 'Please analyze the attached file or image.';
    const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();

    // Ensure or create session scoped strictly to active workspace + user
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
        return safeApiError(sErr, { service: 'ai-agent:chat', action: 'handler_error', fallbackMessage: 'Failed creating session', request });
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

    // Load verified attachments belonging to this workspace + user
    let resolvedAttachments: AiAttachmentInput[] = [];
    if (attachmentIds.length > 0) {
      const { data: upRows } = await supabase
        .from('ai_agent_uploads')
        .select('id, file_name, mime_type, file_size, kind, storage_path, extracted_text')
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .in('id', attachmentIds);

      if (upRows && upRows.length > 0) {
        // Bind orphaned uploads to resolved sessionId
        await supabase
          .from('ai_agent_uploads')
          .update({ session_id: sessionId })
          .eq('workspace_id', workspace.id)
          .eq('user_id', user.id)
          .in('id', upRows.map((u: any) => u.id));

        const admin = createAdminClient();
        resolvedAttachments = await Promise.all(
          upRows.map(async (u: any) => {
            let signedUrl: string | null = null;
            if (u.kind === 'image' && inWorkspaceFolder(workspace.id, u.storage_path)) {
              const { data: sData } = await admin.storage
                .from('ai-agent-uploads')
                .createSignedUrl(u.storage_path, 900);
              signedUrl = sData?.signedUrl || null;
            }
            return {
              id: u.id,
              file_name: u.file_name,
              mime_type: u.mime_type,
              file_size: u.file_size,
              kind: u.kind,
              storage_path: u.storage_path,
              extracted_text: u.extracted_text,
              signed_url: signedUrl,
            } as AiAttachmentInput;
          })
        );
      }
    }

    const attachmentMeta = resolvedAttachments.map((a) => ({
      id: a.id,
      file_name: a.file_name,
      mime_type: a.mime_type,
      file_size: a.file_size,
      kind: a.kind,
      storage_path: a.storage_path,
      signed_url: a.signed_url || null,
    }));

    // Load recent conversation history before saving new prompt
    const { data: priorMsgs } = await supabase
      .from('ai_agent_messages')
      .select('role, content')
      .eq('session_id', sessionId)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: true })
      .limit(12);

    // Save user message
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

    if (uErr) {
      return safeApiError(uErr, { service: 'ai-agent:chat', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const acceptHeader = request.headers.get('accept') || '';
    const wantsStream =
      body.stream === true ||
      (body.stream !== false && acceptHeader.includes('text/event-stream'));

    if (!wantsStream) {
      const aiReply = await runAiOpsTurn({
        workspaceId: workspace.id,
        userId: user.id,
        message,
        history: (priorMsgs || []) as Array<{ role: 'user' | 'assistant'; content: string }>,
        pageContext,
        attachments: resolvedAttachments,
      });

      const { data: assistantMsg, error: aErr } = await supabase
        .from('ai_agent_messages')
        .insert({
          session_id: sessionId,
          workspace_id: workspace.id,
          role: 'assistant',
          content: aiReply.content,
          sources: aiReply.sources,
          follow_up_suggestions: aiReply.followUpSuggestions,
          pending_action: aiReply.pendingAction,
          pending_actions: aiReply.pendingActions,
          action_status: aiReply.pendingActions.length > 0 ? 'pending' : null,
          action_statuses: aiReply.pendingActions.map(() => 'pending'),
          model_used: aiReply.modelUsed,
          tokens_used: aiReply.tokensUsed,
          progress_steps: aiReply.progressSteps,
        })
        .select('*')
        .single();

      if (aErr) {
        return safeApiError(aErr, { service: 'ai-agent:chat', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      return NextResponse.json({
        success: true,
        sessionId,
        model_used: aiReply.modelUsed,
        active_model: aiReply.modelUsed,
        provider: aiReply.provider,
        router_model: aiReply.routerModel,
        router_domain: aiReply.routerDomain,
        tool_calls_made: aiReply.toolCallsMade,
        tokens_used: aiReply.tokensUsed,
        timings: aiReply.timings,
        userMessage: { ...userMsg, attachments: attachmentMeta },
        assistantMessage: {
          ...assistantMsg,
          provider: aiReply.provider,
          active_model: aiReply.modelUsed,
        },
      });
    }

    // SSE Streaming Response
    const encoder = new TextEncoder();
    const abortController = new AbortController();
    request.signal?.addEventListener('abort', () => abortController.abort());

    const stream = new ReadableStream({
      async start(controller) {
        const emit = (ev: AiStreamEvent) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
          } catch {
            // Stream already closed
          }
        };

        try {
          const aiReply = await runAiOpsTurn({
            workspaceId: workspace.id,
            userId: user.id,
            message,
            history: (priorMsgs || []) as Array<{ role: 'user' | 'assistant'; content: string }>,
            pageContext,
            attachments: resolvedAttachments,
            signal: abortController.signal,
            onEvent: emit,
          });

          const { data: assistantMsg, error: aErr } = await supabase
            .from('ai_agent_messages')
            .insert({
              session_id: sessionId,
              workspace_id: workspace.id,
              role: 'assistant',
              content: aiReply.content,
              sources: aiReply.sources,
              follow_up_suggestions: aiReply.followUpSuggestions,
              pending_action: aiReply.pendingAction,
              pending_actions: aiReply.pendingActions,
              action_status: aiReply.pendingActions.length > 0 ? 'pending' : null,
              action_statuses: aiReply.pendingActions.map(() => 'pending'),
              model_used: aiReply.modelUsed,
              tokens_used: aiReply.tokensUsed,
              progress_steps: aiReply.progressSteps,
            })
            .select('*')
            .single();

          if (aErr) {
            console.error('[ai-agent] saving the answer failed:', aErr.message);
            emit({ type: 'error', message: 'The answer could not be saved. Please try again.' });
          } else {
            emit({
              type: 'done',
              sessionId: sessionId!,
              messageId: assistantMsg.id,
              model_used: aiReply.modelUsed,
              active_model: aiReply.modelUsed,
              provider: aiReply.provider,
              router_model: aiReply.routerModel,
              router_domain: aiReply.routerDomain,
              tool_calls_made: aiReply.toolCallsMade,
              tokens_used: aiReply.tokensUsed,
              sources: aiReply.sources,
              follow_up_suggestions: aiReply.followUpSuggestions,
              pending_action: aiReply.pendingAction,
              pending_actions: aiReply.pendingActions,
              progress_steps: aiReply.progressSteps,
            });
          }
        } catch (err: any) {
          if (!abortController.signal.aborted) {
            console.error('[ai-agent] failed:', err?.message);
          emit({ type: 'error', message: publicMessage(err, 'The assistant could not finish. Please try again.') });
          }
        } finally {
          try {
            controller.close();
          } catch {
            // Ignore double-close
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
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('POST /api/ai-agent/chat error:', err);
    return safeApiError(err, { service: 'ai-agent:chat', action: 'handler_error', fallbackMessage: 'AI Ops Agent failed', request });
  }
}
