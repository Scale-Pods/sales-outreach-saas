/**
 * Runs one model step of a ScalePods AI turn: streamed on OpenAI's Responses API, and on any failure on
 * the app's usual router (lib/email/ai-model-router), which also covers Claude.
 */
import {
  runRoutedAgentTurn,
  type ModelSelectionDecision,
  type RoutedChatMessage,
  type RoutedToolCall,
  type RoutedToolDefinition,
  type RoutedTurnResult,
} from '@/lib/email/ai-model-router';
import { isWorkspaceOverAiBudget } from '@/lib/email/ai-budget';
import { recordLlm } from '@/lib/platform/llm-usage';
import { ASSISTANT_MODELS, type AssistantSelection } from './models';
import { callOpenAiResponses, type ProviderItems } from './openai-responses';

export type AssistantTurnResult = Omit<RoutedTurnResult, 'modelUsed'> & { modelUsed: string };

export interface ModelStepInput {
  selection: AssistantSelection;
  messages: RoutedChatMessage[];
  tools: RoutedToolDefinition[];
  signal?: AbortSignal;
  workspaceId?: string;
  /** words as the model writes them */
  onDelta?: (delta: string) => void;
  /** what was streamed so far is to be thrown away */
  onReset?: () => void;
}

export type ModelRunnerFn = (input: ModelStepInput) => Promise<AssistantTurnResult>;

// the model's own output items for a tool round, kept against the router's toolCalls array
const providerItems = new WeakMap<RoutedToolCall[], ProviderItems>();

function fallbackSelection(selection: AssistantSelection): ModelSelectionDecision {
  const claude = selection.provider === 'anthropic';
  return {
    provider: claude ? 'anthropic' : 'openai',
    model: claude ? 'claude-haiku-5-5' : 'gpt-6-luna',
    fallbackProvider: claude ? 'openai' : 'anthropic',
    fallbackModel: claude ? 'gpt-6-luna' : 'claude-haiku-5-5',
    reason: selection.reason,
    isComplex: false,
  };
}

export const runAssistantModelStep: ModelRunnerFn = async (input) => {
  const { selection, messages, tools, signal, workspaceId } = input;
  const apiKey = process.env.OPENAI_API_KEY?.trim();

  if (selection.provider === 'openai' && apiKey && !(await isWorkspaceOverAiBudget(workspaceId))) {
    const models = selection.model === ASSISTANT_MODELS.fast ? [selection.model] : [selection.model, ASSISTANT_MODELS.fast];
    for (const model of models) {
      let streamed = false;
      try {
        const turn = await callOpenAiResponses({
          apiKey,
          model,
          effort: model === selection.model ? selection.effort : 'low',
          messages,
          tools,
          itemsFor: (calls) => providerItems.get(calls),
          onDelta: (d) => {
            streamed = true;
            input.onDelta?.(d);
          },
          signal,
        });
        if (turn.toolCalls.length) providerItems.set(turn.toolCalls, { model, items: turn.items });
        const cached = turn.usage.cachedInput || 0;
        await recordLlm({
          feature: 'assistant.chat',
          workspaceId,
          provider: 'openai',
          model,
          input: Math.max(0, turn.usage.prompt - cached),
          cached,
          output: turn.usage.completion,
        });
        return {
          text: turn.text,
          toolCalls: turn.toolCalls,
          modelUsed: model,
          provider: 'openai',
          fallbackUsed: model !== selection.model,
          usage: turn.usage,
        };
      } catch (err: any) {
        if (signal?.aborted) throw err;
        if (streamed) input.onReset?.();
        console.warn(`[ai/model-runner] ${model} failed: ${String(err?.message || '').slice(0, 200)}`);
      }
    }
  }

  return runRoutedAgentTurn({ selection: fallbackSelection(selection), messages, tools, signal, workspaceId });
};
