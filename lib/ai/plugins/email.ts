/**
 * Email Outreach Domain Plugin (PR 2)
 *
 * Wraps verified Email Copilot read diagnostics and approval-gated `propose_*` tools
 * under `tier: 'metered'` with `0.10` read / `0.25` write credit weights.
 */

import type { AgentDomainPlugin, RegisteredAgentTool } from '@/lib/ai/core/registry';
import {
  OPENAI_TOOLS,
  TOOL_STEP_LABELS,
  executeEmailPluginTool,
  type PageContext,
} from '@/lib/email/ai-ops-agent';

const EMAIL_READ_WEIGHT = 0.1;
const EMAIL_WRITE_WEIGHT = 0.25;

function buildWrappedEmailTools(): RegisteredAgentTool[] {
  return OPENAI_TOOLS.filter((def) => def.function.name !== 'search_help_center').map((def) => {
    const fnName = def.function.name;
    const isApprovalWrite = fnName.startsWith('propose_');
    const labels = TOOL_STEP_LABELS[fnName];

    return {
      name: fnName,
      description: def.function.description || '',
      parameters: (def.function.parameters as Record<string, unknown>) || {
        type: 'object',
        properties: {},
      },
      tier: 'metered',
      creditWeight: isApprovalWrite ? EMAIL_WRITE_WEIGHT : EMAIL_READ_WEIGHT,
      requiresApproval: isApprovalWrite,
      stepLabelStart: labels?.start,
      stepLabelDone: labels?.done,
      async execute(args, ctx) {
        const res = await executeEmailPluginTool({
          fnName,
          args,
          workspaceId: ctx.workspaceId,
          message: ctx.message,
          pageContext: (ctx.pageContext || undefined) as PageContext | undefined,
          customVarKeys: ctx.customVarKeys,
        });

        return {
          ok: !res.toolResult?.error,
          data: res.toolResult,
          error: typeof res.toolResult?.error === 'string' ? res.toolResult.error : undefined,
          sources: res.sources.map((s) => ({
            type: s.type === 'help_article' ? 'help_article' : 'workspace_data',
            title: s.title,
            subtitle: s.url,
            url: s.url,
          })),
          pendingAction: res.pendingActions[0],
        };
      },
    };
  });
}

export const emailPlugin: AgentDomainPlugin = {
  id: 'email',
  label: 'Email Outreach & Unibox',
  enabled: true,
  systemGuidance:
    'For Email Campaigns, Connected Inboxes, Unibox, CRM, or Reply Agents: inspect live workspace records first, never mutate data directly (always stage Approval Cards via `propose_*`), keep cold sequence steps strictly separate from reply-triggered Subsequences, and use official `{{first_name}}` / `{{company}}` / `{{signature}}` variables.',
  kbCategories: ['email_accounts', 'deliverability', 'campaigns', 'compliance', 'unibox_ai'],
  routes: [
    {
      route: '/dashboard/email',
      label: 'Email Accounts',
      description: 'Manage connected Google OAuth, App Password, and SMTP/IMAP inboxes, warmup, and CNAME tracking domains',
    },
    {
      route: '/dashboard/email?tab=fleet',
      label: 'Email Accounts (Fleet)',
      description: 'Connected inbox health, daily send limits, slow ramp, and DNS checks',
    },
    {
      route: '/dashboard/email?tab=campaigns',
      label: 'Email Campaigns',
      description: 'Manage outbound campaigns, sequence steps, subsequences, settings, and bounce analytics',
    },
    {
      route: '/dashboard/email?tab=leads',
      label: 'Email Leads CRM',
      description: 'Browse workspace email leads, lists, and CSV imports',
    },
    {
      route: '/dashboard/email?tab=unibox',
      label: 'Unibox',
      description: 'Unified prospect reply inbox with assignments, internal notes, and AI reply drafts',
    },
    {
      route: '/dashboard/crm',
      label: 'Sales CRM',
      description: 'One pipeline for email and WhatsApp: deals, follow-up tasks and contacts',
    },
    {
      route: '/dashboard/email?tab=reports',
      label: 'Email Reports & Analytics',
      description: 'Cross-campaign deliverability, open/click/reply metrics, and bounce analytics',
    },
    {
      route: '/dashboard/email?tab=agents',
      label: 'AI Reply Agents',
      description: 'Configure Review and Autopilot AI Reply Agents with reply_delay_minutes and OOO guards',
    },
    {
      route: '/dashboard/copilot',
      label: 'AI Copilot Settings',
      description: 'One business profile for email and WhatsApp, business memory, and each channel\'s AI reply settings',
    },
    {
      route: '/dashboard/email?tab=settings',
      label: 'Email Settings Hub',
      description: 'Email-only settings: blocklist, mailbox health and audit logs (account, team, notifications and webhooks are in Workspace Settings)',
    },
    {
      route: '/dashboard/email?tab=settings&section=blocklist',
      label: 'Global DNC Blocklist',
      description: 'Manage blocked emails and domains suppressed from imports and outbound dispatch',
    },
    {
      route: '/dashboard/email?tab=settings&section=webhooks',
      label: 'Webhooks',
      description: 'Configure outbound webhook endpoints for replies, bounces, and unsubscribes',
    },
    {
      route: '/dashboard/email?tab=settings&section=health',
      label: 'Mailbox Health',
      description: 'Inspect worker heartbeats, send capacity, and connection errors',
    },
    {
      route: '/dashboard/email?tab=settings&section=activity',
      label: 'Workspace Audit Logs',
      description: 'Inspect security and AI operation events with CSV export',
    },
    {
      route: '/dashboard/email?tab=settings&section=team',
      label: 'Workspace Team Members',
      description: 'Invite team members and manage workspace roles',
      requiredRoles: ['owner', 'admin'],
    },
  ],
  tools: buildWrappedEmailTools(),
};
