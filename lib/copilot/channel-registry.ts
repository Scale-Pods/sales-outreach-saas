import type { PendingAction } from '@/lib/email/ai-ops-schemas';
import type { RoutedToolDefinition } from '@/lib/email/ai-model-router';

export interface CopilotExecutionContext {
  workspaceId: string;
  userId: string;
  actorEmail?: string | null;
  sessionId?: string | null;
  messageId?: string | null;
  pageContext?: Record<string, any>;
}

export interface CopilotChannelExtension {
  channel: string;
  tools: RoutedToolDefinition[];
  toolLabels: Record<string, { start: string; done: string }>;
  systemPromptFragment?: (pageContext?: Record<string, any>) => string;
  executeReadTool?: (
    toolName: string,
    args: Record<string, any>,
    ctx: CopilotExecutionContext & { addSource?: (s: { title: string; url: string; type: 'help_article' | 'live_data' }) => void }
  ) => Promise<any | null>;
  stageProposalTool?: (
    toolName: string,
    args: Record<string, any>,
    ctx: CopilotExecutionContext & {
      stagePendingAction: (action: PendingAction) => void;
      getStagedCount: () => number;
    }
  ) => Promise<any | null>;
  executePendingAction?: (
    action: Extract<PendingAction, { type: 'custom_channel_action' }>,
    ctx: CopilotExecutionContext
  ) => Promise<{
    ok: boolean;
    summary: string;
    result?: any;
    navigateTo?: string;
    affected?: Record<string, any>;
  } | null>;
}

/**
 * Global channel plugin registry for ScalePods Unified AI Copilot.
 *
 * How Voice (or WhatsApp) integrates without editing Email Copilot core:
 * 1. Define a `CopilotChannelExtension` (`channel: 'voice'`, read/stage tool definitions, labels, handlers).
 * 2. Call `registerCopilotChannelExtension(voiceExtension)` on module init (e.g. imported by `ai-ops-agent.ts` or server entry).
 * 3. Proposals returned with `type: 'custom_channel_action'` automatically render Diff Preview Cards in `ScalePodsAiDrawer`
 *    and execute through your registered `executePendingAction` handler on `/api/email/ai-agent/execute`.
 */
const registry = new Map<string, CopilotChannelExtension>();

export function registerCopilotChannelExtension(extension: CopilotChannelExtension): void {
  if (!extension?.channel) return;
  registry.set(extension.channel, extension);
}

export function getRegisteredChannelExtensions(): CopilotChannelExtension[] {
  return Array.from(registry.values());
}

export function getRegisteredChannelExtension(channel: string): CopilotChannelExtension | undefined {
  return registry.get(channel);
}

export function getRegisteredChannelTools(): RoutedToolDefinition[] {
  const out: RoutedToolDefinition[] = [];
  for (const ext of registry.values()) {
    if (Array.isArray(ext.tools)) out.push(...ext.tools);
  }
  return out;
}

export function getRegisteredChannelToolLabels(): Record<string, { start: string; done: string }> {
  const merged: Record<string, { start: string; done: string }> = {};
  for (const ext of registry.values()) {
    Object.assign(merged, ext.toolLabels || {});
  }
  return merged;
}
