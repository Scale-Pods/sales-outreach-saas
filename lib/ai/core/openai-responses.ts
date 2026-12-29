/**
 * One streamed turn on OpenAI's Responses API. The current GPT-6 models only call tools there once they
 * are allowed to think, and it is what reads screenshots with tools on the same turn.
 * Nothing is stored at OpenAI (`store: false`); reasoning is carried between tool rounds encrypted.
 */
import type { RoutedChatMessage, RoutedTokenUsage, RoutedToolCall, RoutedToolDefinition } from '@/lib/email/ai-model-router';

/** What the model returned for a tool round, to be sent back unchanged with the tool results. */
export type ProviderItems = { model: string; items: unknown[] };

export interface ResponsesTurn {
  text: string;
  toolCalls: RoutedToolCall[];
  items: unknown[];
  usage: RoutedTokenUsage;
}

export function toResponsesInput(
  messages: RoutedChatMessage[],
  model: string,
  itemsFor: (calls: RoutedToolCall[]) => ProviderItems | undefined
): { instructions: string; input: unknown[] } {
  const instructions: string[] = [];
  const input: unknown[] = [];
  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content) instructions.push(m.content);
    } else if (m.role === 'user') {
      if (!m.images?.length) input.push({ role: 'user', content: m.content || ' ' });
      else {
        input.push({
          role: 'user',
          content: [
            { type: 'input_text', text: m.content || ' ' },
            // high detail: the words on a screenshot have to be readable
            ...m.images.map((img) => ({ type: 'input_image', image_url: img.signed_url, detail: 'high' })),
          ],
        });
      }
    } else if (m.role === 'assistant') {
      const kept = m.toolCalls ? itemsFor(m.toolCalls) : undefined;
      if (kept && kept.model === model) {
        input.push(...kept.items);
        continue;
      }
      if (m.content) input.push({ role: 'assistant', content: m.content });
      for (const tc of m.toolCalls || []) {
        input.push({ type: 'function_call', call_id: tc.id, name: tc.name, arguments: tc.argumentsJson || '{}' });
      }
    } else if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.toolCallId || 'unknown', output: m.content || '{}' });
    }
  }
  return { instructions: instructions.join('\n\n'), input };
}

function textOf(items: any[]): string {
  return items
    .filter((i) => i?.type === 'message')
    .flatMap((i) => (Array.isArray(i.content) ? i.content : []))
    .filter((c) => c?.type === 'output_text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('');
}

export async function callOpenAiResponses(params: {
  apiKey: string;
  model: string;
  effort: 'none' | 'low';
  messages: RoutedChatMessage[];
  tools: RoutedToolDefinition[];
  itemsFor: (calls: RoutedToolCall[]) => ProviderItems | undefined;
  onDelta?: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<ResponsesTurn> {
  const { instructions, input } = toResponsesInput(params.messages, params.model, params.itemsFor);
  const body: Record<string, unknown> = {
    model: params.model,
    instructions,
    input,
    reasoning: { effort: params.effort },
    include: ['reasoning.encrypted_content'],
    max_output_tokens: 8192,
    store: false,
    stream: true,
  };
  if (params.tools.length) {
    body.tools = params.tools.map((t) => ({
      type: 'function',
      name: t.function.name,
      description: t.function.description || '',
      parameters: t.function.parameters || { type: 'object', properties: {} },
      strict: false,
    }));
  }

  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${params.apiKey}` },
    body: JSON.stringify(body),
    signal: params.signal,
  });
  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    const err: any = new Error(`OpenAI request failed (${res.status}): ${errText.slice(0, 220)}`);
    err.statusCode = res.status;
    throw err;
  }

  const done: unknown[] = [];
  let final: any = null;
  let streamed = '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    let ev: any;
    try {
      ev = JSON.parse(line.slice(5).trim());
    } catch {
      return;
    }
    if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
      streamed += ev.delta;
      params.onDelta?.(ev.delta);
    } else if (ev.type === 'response.output_item.done' && ev.item) {
      done.push(ev.item);
    } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
      final = ev.response;
    } else if (ev.type === 'response.failed' || ev.type === 'error') {
      throw new Error(`OpenAI could not answer: ${String(ev.response?.error?.message || ev.message || 'unknown error').slice(0, 200)}`);
    }
  };
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) handle(line.trim());
  }
  handle(buffer.trim());
  if (!final) throw new Error('OpenAI stopped before finishing the answer.');

  const items: any[] = Array.isArray(final.output) && final.output.length ? final.output : (done as any[]);
  const u = final.usage || {};
  return {
    text: textOf(items) || streamed,
    toolCalls: items
      .filter((i) => i?.type === 'function_call' && i.name)
      .map((i) => ({ id: String(i.call_id), name: String(i.name), argumentsJson: String(i.arguments || '{}') })),
    items,
    usage: {
      prompt: Number(u.input_tokens || 0),
      cachedInput: Number(u.input_tokens_details?.cached_tokens || 0),
      // thinking tokens are already inside output_tokens, so they aren't counted again
      completion: Number(u.output_tokens || 0),
      reasoning: 0,
      total: Number(u.total_tokens || 0),
    },
  };
}
