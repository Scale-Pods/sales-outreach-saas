/**
 * WhatsApp Domain Plugin
 *
 * Reads the workspace's WhatsApp campaigns, results and templates, and can propose a campaign, which is
 * saved as a draft after the person approves the card. There is no tool that starts or sends one. How-to
 * questions are still answered from the guides in lib/ai/kb/whatsapp-articles.ts.
 */

import type { AgentDomainPlugin } from '@/lib/ai/core/registry';
import { AUDIENCE_PARAMETERS } from '@/lib/ai/channel-tools/audience-parameters';
import { workspaceTool } from './tool';

const tools = () => import('@/lib/ai/channel-tools/whatsapp');

export const whatsappPlugin: AgentDomainPlugin = {
  id: 'whatsapp',
  label: 'WhatsApp Outreach',
  enabled: true,
  systemGuidance: [
    'For any WhatsApp question about how things work (screens, Meta accounts, business or number verification, connecting a number, templates, approval and rejection, limits, quality, costs, failed messages, campaigns, chats, AI replies), call `search_help_center` with "whatsapp" and the key words before answering.',
    'Answer those from the guides. Give the steps and the screen names they use, and link the guide. If they do not cover it, say you are not sure and point to Help & support; never guess a Meta rule, limit, price or waiting time.',
    'Meta decides approvals, verification, quality and restrictions: never promise an outcome or a time.',
    'For this workspace\'s own campaigns, results and templates, use the WhatsApp tools when you have them and answer only with numbers they return. Without them, never say you checked; say which screen shows it.',
    'A WhatsApp campaign can only send templates Meta has approved. Pick from `list_whatsapp_templates`. If none fits, write the new message text for the person to submit in WhatsApp settings, Templates.',
    'You can only save a WhatsApp campaign as a draft. Never say it was started or sent; the person presses Start.',
    'Never ask for a password, verification code, PIN or access token.',
  ].join(' '),
  kbCategories: ['whatsapp'],
  routes: [
    { route: '/dashboard/whatsapp', label: 'WhatsApp Overview', description: 'WhatsApp setup checklist, latest numbers and chats waiting' },
    { route: '/dashboard/whatsapp/settings', label: 'WhatsApp Settings', description: 'Connect a number, templates, what the AI knows, AI replies, alerts and sending rules' },
    { route: '/dashboard/whatsapp/campaigns', label: 'WhatsApp Campaigns', description: 'Create, start, pause and check WhatsApp campaigns' },
    { route: '/dashboard/whatsapp/messages', label: 'WhatsApp Conversations', description: 'Read and reply to WhatsApp chats' },
    { route: '/dashboard/whatsapp/analytics', label: 'WhatsApp Analytics', description: 'Delivery, reads, replies and failure reasons' },
  ],
  tools: [
    workspaceTool({
      name: 'list_whatsapp_campaigns',
      description: 'List this workspace\'s WhatsApp campaigns with their status and how many people are waiting, sent, replied or failed.',
      start: 'Checking WhatsApp campaigns...',
      done: 'Checked WhatsApp campaigns',
      run: async (_args, ctx) => (await tools()).listWhatsAppCampaigns(ctx.workspaceId),
    }),
    workspaceTool({
      name: 'get_whatsapp_results',
      description: 'Real results of WhatsApp campaigns: sent, delivered, read, failed and why, replies and what they said. Use for "how did my WhatsApp campaign do?".',
      properties: {
        campaign: { type: 'string', description: 'Campaign name or id; leave out for all campaigns' },
        days: { type: 'integer', description: 'Only the last N days. Leave out for a campaign\'s whole life (all campaigns: 30 days).' },
      },
      start: 'Counting WhatsApp results...',
      done: 'Counted WhatsApp results',
      run: async (args, ctx) => (await tools()).whatsAppResults(ctx.workspaceId, args),
    }),
    workspaceTool({
      name: 'list_whatsapp_templates',
      description: 'The sales message templates on this workspace\'s WhatsApp number, with Meta\'s approval status, text and blanks to fill.',
      start: 'Reading WhatsApp templates...',
      done: 'Read WhatsApp templates',
      run: async (_args, ctx) => (await tools()).listWhatsAppTemplates(ctx.workspaceId),
    }),
    workspaceTool({
      name: 'propose_whatsapp_campaign',
      description: 'Propose a new WhatsApp campaign. Approving the card saves it as a DRAFT with the leads added; nothing is sent. Needs template names from list_whatsapp_templates and who it is for.',
      properties: {
        name: { type: 'string' },
        audience: AUDIENCE_PARAMETERS,
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              template: { type: 'string', description: 'Approved template name' },
              language: { type: 'string' },
              params: { type: 'array', items: { type: 'string' }, description: 'One value per blank, in order: {{first_name}}, {{company}}, {{job_title}} or fixed words' },
              delay_days: { type: 'integer', description: 'Days after the message before (follow-ups)' },
            },
            required: ['template'],
          },
        },
        timezone: { type: 'string' },
        send_days: { type: 'array', items: { type: 'string', enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] } },
        send_window_start: { type: 'string', description: 'HH:MM' },
        send_window_end: { type: 'string', description: 'HH:MM' },
      },
      required: ['name', 'audience', 'steps'],
      proposes: true,
      start: 'Preparing a WhatsApp draft...',
      done: 'Prepared a WhatsApp draft card',
      run: async (args, ctx) => (await tools()).proposeWhatsAppCampaign(ctx.workspaceId, args),
    }),
  ],
};
