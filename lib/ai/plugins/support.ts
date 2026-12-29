/** Troubleshooting across channels, from the workspace's own data. Read only. */
import type { AgentDomainPlugin } from '@/lib/ai/core/registry';
import { workspaceTool } from './tool';

const tools = () => import('@/lib/ai/channel-tools/diagnose');
const WHO = { type: 'string', description: 'Name, phone number or email of the person, when they named one or a screenshot shows one. Leave out to check the newest unanswered one.' };

export const supportPlugin: AgentDomainPlugin = {
  id: 'support',
  label: 'Troubleshooting (their own settings and chats)',
  enabled: true,
  systemGuidance: [
    'For "why did the AI not reply", "they got nothing" or "it is not answering": use `diagnose_whatsapp_chat` or `diagnose_email_replies` (both if the channel is unclear and nothing shows it).',
    'For "nothing works", "not sending", "not connecting" or a setup question about their account: use `check_workspace_setup`, then the matching tool.',
    'Report `what_stands_in_the_way` in order, with its fix and screen. These tools read the state now; say so if the message is old. You cannot change settings or send messages with them.',
  ].join(' '),
  kbCategories: [],
  routes: [{ route: '/dashboard/support', label: 'Help & Support', description: 'Reach a person at ScalePods' }],
  tools: [
    workspaceTool({
      name: 'diagnose_whatsapp_chat',
      description: 'Find out why a WhatsApp message got no reply (or confirm it did): checks the number, pause, opt-out, AI rules, approval, hours, limits, credits, drafts and send errors for one chat.',
      properties: { who: WHO },
      start: 'Checking that WhatsApp chat...',
      done: 'Checked the WhatsApp chat',
      run: async (args, ctx) => (await tools()).diagnoseWhatsAppChat(ctx.workspaceId, args),
    }),
    workspaceTool({
      name: 'diagnose_email_replies',
      description: 'Find out why an incoming email got no reply: checks the inbox, Reply Agent coverage, drafts waiting and what the agent recorded.',
      properties: { who: WHO },
      start: 'Checking that email thread...',
      done: 'Checked the email thread',
      run: async (args, ctx) => (await tools()).diagnoseEmailReplies(ctx.workspaceId, args),
    }),
    workspaceTool({
      name: 'check_workspace_setup',
      description: 'One look at credits, WhatsApp numbers and AI reply settings, failed WhatsApp messages, email inboxes, Reply Agents and campaigns that are not running.',
      start: 'Checking your setup...',
      done: 'Checked your setup',
      run: async (_args, ctx) => (await tools()).checkWorkspaceSetup(ctx.workspaceId),
    }),
  ],
};
