import { inWorkspaceFolder } from '@/lib/email/storage-paths';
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
import type { RoutedImageAttachment } from '@/lib/email/ai-model-router';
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
    const documentBlocks: string[] = [];
    const imageAttachments: RoutedImageAttachment[] = [];
    const attachmentKinds: Array<{ kind: string }> = [];
    const attachmentMeta: Array<Record<string, any>> = [];

    if (attachmentIds.length > 0) {
      const { data: upRows } = await supabase
        .from('ai_agent_uploads')
        .select('id, file_name, mime_type, file_size, kind, storage_path, extracted_text')
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .in('id', attachmentIds);

      if (upRows && upRows.length > 0) {
        await supabase
          .from('ai_agent_uploads')
          .update({ session_id: sessionId })
          .eq('workspace_id', workspace.id)
          .eq('user_id', user.id)
          .in(
            'id',
            upRows.map((u: any) => u.id)
          );

        for (const u of upRows as any[]) {
          attachmentKinds.push({ kind: u.kind });
          let signedUrl: string | null = null;
          if (u.kind === 'image' && inWorkspaceFolder(workspace.id, u.storage_path)) {
            try {
              const { data: sData } = await admin.storage
                .from('ai-agent-uploads')
                .createSignedUrl(u.storage_path, 900);
              signedUrl = sData?.signedUrl || null;
              const { data: blobData, error: dlErr } = await admin.storage
                .from('ai-agent-uploads')
                .download(u.storage_path);
              if (!dlErr && blobData) {
                const buf = Buffer.from(await blobData.arrayBuffer());
                imageAttachments.push({
                  mime_type: u.mime_type || 'image/png',
                  signed_url: `data:${u.mime_type || 'image/png'};base64,${buf.toString('base64')}`,
                });
              }
            } catch {
              // Skip unreadable image gracefully
            }
          } else if (u.kind === 'document' && u.extracted_text) {
            documentBlocks.push(
              `\n[ATTACHED FILE: ${u.file_name} (${u.mime_type})]\n${String(u.extracted_text).slice(0, 32000)}\n[/ATTACHED FILE]`
            );
          }

          attachmentMeta.push({
            id: u.id,
            file_name: u.file_name,
            mime_type: u.mime_type,
            file_size: u.file_size,
            kind: u.kind,
            storage_path: u.storage_path,
            signed_url: signedUrl,
          });
        }
      }
    }

    const { data: priorMsgs } = await supabase
      .from('ai_agent_messages')
      .select('role, content')
      .eq('session_id', sessionId)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: true })
      .limit(12);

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
        history: (priorMsgs || []) as Array<{ role: 'user' | 'assistant'; content: string }>,
        pageContext,
        images: imageAttachments,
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
            history: (priorMsgs || []) as Array<{ role: 'user' | 'assistant'; content: string }>,
            pageContext,
            images: imageAttachments,
            documentBlocks,
            attachmentKinds,
            confirmMetered,
            idempotencyKey,
            messageId: userMsg.id,
            conversationId: sessionId,
            signal: abortController.signal,
            onEvent: emit,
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
            emit({
              type: 'error',
              code: err?.code || 'AI_ROUTER_ERROR',
              message: publicMessage(err, 'The assistant could not finish. Please try again.'),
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
