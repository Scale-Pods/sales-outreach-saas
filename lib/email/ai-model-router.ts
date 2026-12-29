import { recordLlm } from '@/lib/platform/llm-usage';
import { isWorkspaceOverAiBudget } from './ai-budget';
import { chargeWorkspaceCredits, creditsForModelCall, isOutOfCredits } from '@/lib/credits/charge';
import { randomUUID } from 'node:crypto';
/**
 * Multi-Provider AI Operations Model Router (Slice 25C)
 *
 * Dynamically routes ScalePods AI Ops turns between:
 *  - Anthropic `claude-haiku-5-5` (copywriting, multi-step sequences, subsequences, compound workflows)
 *  - OpenAI `gpt-6-luna` (fast diagnostics, read-only Q&A, single-step toggles, fallback)
 *
 * Normalizes tool schemas, multi-round tool calls, and token usage with zero-downtime fallback.
 */

export type AiProvider = 'anthropic' | 'openai';

export type AiModelUsed =
  | 'claude-haiku-5-5'
  | 'gpt-6-luna'
  | 'gpt-6-sol'
  | 'gpt-4o'
  | 'gpt-4o-mini';

export interface RoutedToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters: Record<string, any>;
  };
}

export interface RoutedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface RoutedImageAttachment {
  mime_type: string;
  signed_url: string;
}

export interface RoutedChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  images?: RoutedImageAttachment[];
  toolCalls?: RoutedToolCall[];
  toolCallId?: string;
  name?: string;
}

export interface RoutedTokenUsage {
  prompt: number;
  completion: number;
  total: number;
  cachedInput?: number;
  reasoning?: number;
}

export interface ModelSelectionDecision {
  provider: AiProvider;
  model: AiModelUsed;
  fallbackProvider: AiProvider;
  fallbackModel: AiModelUsed;
  reason: string;
  isComplex: boolean;
}

export interface RoutedTurnResult {
  text: string;
  toolCalls: RoutedToolCall[];
  modelUsed: AiModelUsed;
  provider: AiProvider;
  fallbackUsed: boolean;
  fallbackReason?: string;
  usage: RoutedTokenUsage;
  /** set when the call was charged to the workspace's credits here */
  creditsCharged?: number;
}

export function selectOpsModel(params: {
  message: string;
  routerDomain?: string | null;
  activeSubTab?: string | null;
  attachments?: Array<{ kind: string }>;
  preferredModelOverride?: AiModelUsed;
}): ModelSelectionDecision {
  const attachments = params.attachments || [];
  const hasAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());

  if (attachments.some((a) => a.kind === 'image')) {
    return {
      provider: 'openai',
      model: 'gpt-4o',
      fallbackProvider: hasAnthropicKey ? 'anthropic' : 'openai',
      fallbackModel: hasAnthropicKey ? 'claude-haiku-5-5' : 'gpt-6-luna',
      reason: 'multimodal_vision_image',
      isComplex: true,
    };
  }

  if (params.preferredModelOverride === 'claude-haiku-5-5' && hasAnthropicKey) {
    return {
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      fallbackProvider: 'openai',
      fallbackModel: 'gpt-6-luna',
      reason: 'explicit_override_claude_haiku',
      isComplex: true,
    };
  }
  if (params.preferredModelOverride === 'gpt-6-luna' && hasOpenAiKey) {
    return {
      provider: 'openai',
      model: 'gpt-6-luna',
      fallbackProvider: hasAnthropicKey ? 'anthropic' : 'openai',
      fallbackModel: hasAnthropicKey ? 'claude-haiku-5-5' : 'gpt-4o-mini',
      reason: 'explicit_override_gpt6_luna',
      isComplex: false,
    };
  }

  const msg = (params.message || '').trim();
  const hasDocument = attachments.some((a) => a.kind === 'document');
  const isDiagnosticOrQuickRead =
    /\b(diagnos|why\b|not\s+sending|health|worker|heartbeat|analytics|list\b|status\b|show\s+me|what\s+is|how\s+do\s+i)\b/i.test(
      msg
    ) &&
    !/\b(create|write|rewrite|draft|copy|step|sequence|subsequence|schedule|window|settings)\b/i.test(msg);

  const isSimpleToggle =
    /^(pause|resume|activate|start|stop)\s+(the\s+)?(campaign|inbox|account)/i.test(msg) &&
    msg.length < 120;

  const isComplexWorkflowOrCopy =
    hasDocument ||
    params.activeSubTab === 'subsequences' ||
    params.activeSubTab === 'editor' ||
    msg.length >= 160 ||
    /\b(create\s+campaign|sequence|subsequence|followup|follow-up|step\s*\d+|variant|copy|rewrite|spintax|cold\s+email|reply\s+agent|settings|schedule|timezone|window|blocklist)\b/i.test(
      msg
    );

  const preferClaude =
    hasAnthropicKey &&
    !isDiagnosticOrQuickRead &&
    !isSimpleToggle &&
    (isComplexWorkflowOrCopy || params.routerDomain === 'campaign_ops');

  if (preferClaude) {
    return {
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      fallbackProvider: 'openai',
      fallbackModel: 'gpt-6-luna',
      reason: 'complex_ops_or_copywriting_claude_haiku_5_5',
      isComplex: true,
    };
  }

  if (hasOpenAiKey) {
    return {
      provider: 'openai',
      model: 'gpt-6-luna',
      fallbackProvider: hasAnthropicKey ? 'anthropic' : 'openai',
      fallbackModel: hasAnthropicKey ? 'claude-haiku-5-5' : 'gpt-4o-mini',
      reason: isDiagnosticOrQuickRead ? 'fast_diagnostics_gpt6_luna' : 'fast_ops_gpt6_luna',
      isComplex: isComplexWorkflowOrCopy,
    };
  }

  if (hasAnthropicKey) {
    return {
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      fallbackProvider: 'anthropic',
      fallbackModel: 'claude-haiku-5-5',
      reason: 'openai_key_absent_fallback_claude',
      isComplex: isComplexWorkflowOrCopy,
    };
  }

  return {
    provider: 'openai',
    model: 'gpt-6-luna',
    fallbackProvider: 'openai',
    fallbackModel: 'gpt-4o',
    reason: 'default_gpt6_luna',
    isComplex: isComplexWorkflowOrCopy,
  };
}

export function toOpenAiTools(tools: RoutedToolDefinition[]) {
  return tools.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.function.name,
      description: t.function.description || '',
      parameters: t.function.parameters || { type: 'object', properties: {} },
    },
  }));
}

export function toAnthropicTools(tools: RoutedToolDefinition[]) {
  return tools.map((t) => ({
    name: t.function.name,
    description: t.function.description || '',
    input_schema: t.function.parameters || { type: 'object', properties: {} },
  }));
}

export function toOpenAiMessages(messages: RoutedChatMessage[]): any[] {
  const out: any[] = [];
  for (const m of messages) {
    if (m.role === 'system') {
      out.push({ role: 'system', content: m.content || '' });
    } else if (m.role === 'user') {
      if (m.images && m.images.length > 0) {
        const parts: any[] = [{ type: 'text', text: m.content || '' }];
        for (const img of m.images) {
          parts.push({ type: 'image_url', image_url: { url: img.signed_url } });
        }
        out.push({ role: 'user', content: parts });
      } else {
        out.push({ role: 'user', content: m.content || '' });
      }
    } else if (m.role === 'assistant') {
      const msg: any = {
        role: 'assistant',
        content: m.content ?? null,
      };
      if (m.toolCalls && m.toolCalls.length > 0) {
        msg.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.argumentsJson,
          },
        }));
      }
      out.push(msg);
    } else if (m.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId || 'unknown',
        content: m.content || '{}',
      });
    }
  }
  return out;
}

export function toAnthropicPayload(messages: RoutedChatMessage[]): {
  system: string;
  messages: any[];
} {
  const systemParts: string[] = [];
  const rawAnthropicMsgs: any[] = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content) systemParts.push(m.content);
      continue;
    }

    if (m.role === 'user') {
      const blocks: any[] = [];
      if (m.content) blocks.push({ type: 'text', text: m.content });
      if (m.images && m.images.length > 0) {
        for (const img of m.images) {
          // an image sent inline arrives as a data: URL, which Anthropic takes as base64, not as a url
          const inline = /^data:([^;]+);base64,(.+)$/.exec(img.signed_url);
          blocks.push({ type: 'image', source: inline ? { type: 'base64', media_type: inline[1], data: inline[2] } : { type: 'url', url: img.signed_url } });
        }
      }
      if (blocks.length === 0) blocks.push({ type: 'text', text: ' ' });
      rawAnthropicMsgs.push({ role: 'user', content: blocks });
      continue;
    }

    if (m.role === 'assistant') {
      const blocks: any[] = [];
      if (m.content && m.content.trim()) {
        blocks.push({ type: 'text', text: m.content });
      }
      if (m.toolCalls && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          let parsedInput: Record<string, any> = {};
          try {
            parsedInput = JSON.parse(tc.argumentsJson || '{}');
          } catch {
            parsedInput = {};
          }
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: parsedInput,
          });
        }
      }
      if (blocks.length === 0) blocks.push({ type: 'text', text: ' ' });
      rawAnthropicMsgs.push({ role: 'assistant', content: blocks });
      continue;
    }

    if (m.role === 'tool') {
      rawAnthropicMsgs.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: m.toolCallId || 'unknown',
            content: m.content || '{}',
          },
        ],
      });
    }
  }

  // Merge consecutive messages of the same role so Anthropic strict turn alternation passes
  const merged: any[] = [];
  for (const msg of rawAnthropicMsgs) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = [...prev.content, ...msg.content];
    } else {
      merged.push(msg);
    }
  }

  return {
    system: systemParts.join('\n\n'),
    messages: merged,
  };
}

async function callAnthropicOnce(params: {
  apiKey: string;
  model: AiModelUsed;
  messages: RoutedChatMessage[];
  tools: RoutedToolDefinition[];
  /** the longest answer allowed; left out, the usual generous limit */
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<RoutedTurnResult> {
  const { system, messages } = toAnthropicPayload(params.messages);
  const anthropicTools = toAnthropicTools(params.tools);

  const body: Record<string, any> = {
    model: params.model,
    max_tokens: params.maxTokens ?? 4096,
    system,
    messages,
  };
  if (anthropicTools.length > 0) {
    body.tools = anthropicTools;
    body.tool_choice = { type: 'auto' };
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': params.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: params.signal,
  });

  if (!res.ok) {
    const errText = await res.text();
    const err: any = new Error(`Anthropic request failed (${res.status}): ${errText.slice(0, 220)}`);
    err.statusCode = res.status;
    err.responseBody = errText;
    throw err;
  }

  const json = await res.json();
  const blocks: any[] = Array.isArray(json.content) ? json.content : [];
  const textParts: string[] = [];
  const toolCalls: RoutedToolCall[] = [];

  for (const b of blocks) {
    if (b.type === 'text' && typeof b.text === 'string') {
      textParts.push(b.text);
    } else if (b.type === 'tool_use' && b.name) {
      toolCalls.push({
        id: String(b.id || `call_${Math.random().toString(36).slice(2, 10)}`),
        name: String(b.name),
        argumentsJson: JSON.stringify(b.input || {}),
      });
    }
  }

  const promptTokens = Number(json.usage?.input_tokens || 0);
  const cachedTokens = Number(json.usage?.cache_read_input_tokens || 0);
  const completionTokens = Number(json.usage?.output_tokens || 0);

  return {
    text: textParts.join('\n').trim(),
    toolCalls,
    modelUsed: params.model,
    provider: 'anthropic',
    fallbackUsed: false,
    usage: {
      prompt: promptTokens,
      cachedInput: cachedTokens,
      completion: completionTokens,
      reasoning: 0,
      total: promptTokens + completionTokens,
    },
  };
}

async function callOpenAiOnce(params: {
  apiKey: string;
  preferredModel: AiModelUsed;
  isComplex: boolean;
  messages: RoutedChatMessage[];
  tools: RoutedToolDefinition[];
  /** the longest answer allowed; left out, the usual generous limit */
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<RoutedTurnResult> {
  const openAiMsgs = toOpenAiMessages(params.messages);
  const openAiTools = toOpenAiTools(params.tools);
  const secondaryModel: AiModelUsed = params.isComplex ? 'gpt-4o' : 'gpt-4o-mini';

  const candidates: AiModelUsed[] =
    params.preferredModel === secondaryModel
      ? [params.preferredModel]
      : params.preferredModel === 'gpt-4o' || params.preferredModel === 'gpt-4o-mini'
      ? [params.preferredModel]
      : [params.preferredModel, secondaryModel];

  let lastErrorText = '';
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const isGpt6 = model.startsWith('gpt-6');
    const payload: Record<string, any> = {
      model,
      messages: openAiMsgs,
      tools: openAiTools,
      tool_choice: 'auto',
    };
    if (isGpt6) {
      payload.reasoning_effort = 'none';
      payload.max_completion_tokens = params.maxTokens ?? 8192;
    } else {
      payload.temperature = 0.2;
      payload.max_tokens = params.maxTokens ?? 8192;
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: params.signal,
    });

    if (res.ok) {
      const json = await res.json();
      const choice = json.choices?.[0]?.message;
      if (!choice) throw new Error('Empty response from OpenAI');

      const toolCalls: RoutedToolCall[] = Array.isArray(choice.tool_calls)
        ? choice.tool_calls.map((tc: any) => ({
            id: String(tc.id || `call_${Math.random().toString(36).slice(2, 10)}`),
            name: String(tc.function?.name || ''),
            argumentsJson: String(tc.function?.arguments || '{}'),
          }))
        : [];

      return {
        text: typeof choice.content === 'string' ? choice.content : '',
        toolCalls,
        modelUsed: model,
        provider: 'openai',
        fallbackUsed: i > 0,
        fallbackReason: i > 0 ? lastErrorText.slice(0, 120) : undefined,
        usage: {
          prompt: Number(json.usage?.prompt_tokens || 0),
          cachedInput: Number(json.usage?.prompt_tokens_details?.cached_tokens || 0),
          completion: Number(json.usage?.completion_tokens || 0),
          reasoning: Number(json.usage?.completion_tokens_details?.reasoning_tokens || 0),
          total: Number(json.usage?.total_tokens || 0),
        },
      };
    }

    lastErrorText = await res.text();
    const isModelMissingOrTransient =
      res.status === 404 ||
      res.status === 429 ||
      res.status >= 500 ||
      /model_not_found|does not exist|not found/i.test(lastErrorText);
    if (!isModelMissingOrTransient || i === candidates.length - 1) {
      const err: any = new Error(`OpenAI request failed (${res.status}): ${lastErrorText.slice(0, 220)}`);
      err.statusCode = res.status;
      throw err;
    }
  }

  throw new Error(`OpenAI request failed: ${lastErrorText.slice(0, 220)}`);
}

/**
 * One model turn on the platform's keys; what it used is recorded in ai_usage_log.
 * With `charge`, the workspace's credits are checked first and charged for the tokens used. The copilot
 * leaves it off because it reserves and settles credits itself.
 */
export async function runRoutedAgentTurn(
  params: Parameters<typeof routeAgentTurn>[0] & { workspaceId?: string; feature?: string; charge?: boolean }
): Promise<RoutedTurnResult> {
  const refused = (text: string, reason: string): RoutedTurnResult => ({
    text,
    toolCalls: [],
    modelUsed: params.selection.model,
    provider: params.selection.provider,
    fallbackUsed: true,
    fallbackReason: reason,
    usage: { prompt: 0, completion: 0, total: 0 },
  });
  if (params.charge && (await isOutOfCredits(params.workspaceId))) {
    return refused("This workspace has no AI credits left, so I can't answer right now. They refill with your plan each month.", 'ai_credits_exhausted');
  }
  // Same monthly cap as every other email AI feature: no model call once it's reached.
  if (await isWorkspaceOverAiBudget(params.workspaceId)) {
    return refused("This workspace has used its AI budget for this month, so I can't answer right now. It resets on the 1st of next month.", 'ai_budget_reached');
  }
  const turn = await routeAgentTurn(params);
  const u = turn.usage;
  const feature = params.feature ?? 'assistant.chat';
  const input = turn.provider === 'anthropic' ? u.prompt : Math.max(0, u.prompt - (u.cachedInput || 0));
  await recordLlm({
    feature,
    workspaceId: params.workspaceId,
    provider: turn.provider,
    model: turn.modelUsed,
    input,
    cached: u.cachedInput,
    output: u.completion,
  });
  if (params.charge && params.workspaceId) {
    const { credits, costUsd } = creditsForModelCall(turn.modelUsed, input, u.cachedInput || 0, u.completion);
    if (credits > 0) {
      await chargeWorkspaceCredits({
        workspaceId: params.workspaceId,
        feature,
        credits,
        providerCostUsd: costUsd,
        model: turn.modelUsed,
        inputTokens: input + (u.cachedInput || 0),
        outputTokens: u.completion,
        idempotencyKey: `llm:${feature}:${randomUUID()}`,
        // the model has already run: take what is left rather than nothing
        allowPartial: true,
      });
    }
    turn.creditsCharged = credits;
  }
  return turn;
}

async function routeAgentTurn(params: {
  selection: ModelSelectionDecision;
  messages: RoutedChatMessage[];
  tools: RoutedToolDefinition[];
  /** the longest answer allowed; left out, the usual generous limit */
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<RoutedTurnResult> {
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim() || '';
  const openAiKey = process.env.OPENAI_API_KEY?.trim() || '';

  if (params.selection.provider === 'anthropic') {
    if (!anthropicKey) {
      if (!openAiKey) {
        throw new Error('Neither ANTHROPIC_API_KEY nor OPENAI_API_KEY is configured.');
      }
      const res = await callOpenAiOnce({
        apiKey: openAiKey,
        preferredModel: 'gpt-6-luna',
        isComplex: params.selection.isComplex,
        messages: params.messages,
        tools: params.tools,
        maxTokens: params.maxTokens,
        signal: params.signal,
      });
      return {
        ...res,
        fallbackUsed: true,
        fallbackReason: 'ANTHROPIC_API_KEY missing',
      };
    }

    try {
      return await callAnthropicOnce({
        apiKey: anthropicKey,
        model: params.selection.model,
        messages: params.messages,
        tools: params.tools,
        maxTokens: params.maxTokens,
        signal: params.signal,
      });
    } catch (err: any) {
      const status = Number(err?.statusCode || 0);
      const msg = String(err?.message || '');
      const shouldFallback =
        !openAiKey
          ? false
          : status === 400 ||
            status === 401 ||
            status === 403 ||
            status === 404 ||
            status === 429 ||
            status >= 500 ||
            /not_found|model|overloaded|rate_limit|fetch|timeout|abort/i.test(msg);

      if (!shouldFallback || !openAiKey) {
        throw err;
      }

      console.warn(
        `[AI Model Router] Primary provider ${params.selection.model} failed (${msg.slice(0, 140)}); falling back to OpenAI gpt-6-luna.`
      );
      const fallbackRes = await callOpenAiOnce({
        apiKey: openAiKey,
        preferredModel: 'gpt-6-luna',
        isComplex: params.selection.isComplex,
        messages: params.messages,
        tools: params.tools,
        maxTokens: params.maxTokens,
        signal: params.signal,
      });
      return {
        ...fallbackRes,
        fallbackUsed: true,
        fallbackReason: msg.slice(0, 140),
      };
    }
  }

  // Primary provider: OpenAI (gpt-6-luna or gpt-4o)
  if (!openAiKey) {
    if (!anthropicKey) {
      throw new Error('Neither OPENAI_API_KEY nor ANTHROPIC_API_KEY is configured.');
    }
    const res = await callAnthropicOnce({
      apiKey: anthropicKey,
      model: 'claude-haiku-5-5',
      messages: params.messages,
      tools: params.tools,
      maxTokens: params.maxTokens,
      signal: params.signal,
    });
    return {
      ...res,
      fallbackUsed: true,
      fallbackReason: 'OPENAI_API_KEY missing',
    };
  }

  try {
    return await callOpenAiOnce({
      apiKey: openAiKey,
      preferredModel: params.selection.model,
      isComplex: params.selection.isComplex,
      messages: params.messages,
      tools: params.tools,
      maxTokens: params.maxTokens,
      signal: params.signal,
    });
  } catch (err: any) {
    if (!anthropicKey) throw err;
    console.warn(
      `[AI Model Router] OpenAI ${params.selection.model} failed (${String(err?.message || '').slice(0, 140)}); falling back to claude-haiku-5-5.`
    );
    const res = await callAnthropicOnce({
      apiKey: anthropicKey,
      model: 'claude-haiku-5-5',
      messages: params.messages,
      tools: params.tools,
      maxTokens: params.maxTokens,
      signal: params.signal,
    });
    return {
      ...res,
      fallbackUsed: true,
      fallbackReason: String(err?.message || '').slice(0, 140),
    };
  }
}
