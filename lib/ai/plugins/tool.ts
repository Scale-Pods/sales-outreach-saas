/**
 * Short form for the metered tools of the WhatsApp, CRM and Outreach plugins. Their code is loaded
 * only when a tool runs, so registering the plugins stays light.
 */
import type { RegisteredAgentTool, ToolExecutionContext, ToolExecutionResult } from '@/lib/ai/core/registry';

export function workspaceTool(t: {
  name: string;
  description: string;
  properties?: Record<string, unknown>;
  required?: string[];
  /** a proposal stages an approval card; nothing changes until the person presses Approve */
  proposes?: boolean;
  start: string;
  done: string;
  run: (args: Record<string, any>, ctx: ToolExecutionContext) => Promise<ToolExecutionResult>;
}): RegisteredAgentTool {
  return {
    name: t.name,
    description: t.description,
    parameters: { type: 'object', properties: t.properties ?? {}, ...(t.required ? { required: t.required } : {}) },
    tier: 'metered',
    creditWeight: t.proposes ? 0.25 : 0.1,
    requiresApproval: t.proposes,
    stepLabelStart: t.start,
    stepLabelDone: t.done,
    async execute(args, ctx) {
      try {
        return await t.run(args, ctx);
      } catch (e) {
        console.error(`[ai] ${t.name}:`, (e as Error)?.message);
        return { ok: false, error: 'That could not be read just now. Say so, and do not guess the answer.' };
      }
    },
  };
}
