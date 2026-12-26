/**
 * WhatsApp Domain Plugin
 *
 * No tools of its own: the guides in lib/ai/kb/whatsapp-articles.ts are read with
 * `search_help_center`. It adds the WhatsApp screens the assistant may link to and tells it how to
 * answer WhatsApp questions.
 */

import type { AgentDomainPlugin } from '@/lib/ai/core/registry';

export const whatsappPlugin: AgentDomainPlugin = {
  id: 'whatsapp',
  label: 'WhatsApp Outreach',
  enabled: true,
  systemGuidance: [
    'For any WhatsApp question (screens, Meta accounts, business or number verification, connecting a number, templates, approval and rejection, limits, quality, costs, failed messages, campaigns, chats, AI replies), call `search_help_center` with "whatsapp" and the key words before answering.',
    'Answer from those guides. Give the steps and the screen names they use, and link the guide. If they do not cover it, say you are not sure and point to Help & support; never guess a Meta rule, limit, price or waiting time.',
    'Meta decides approvals, verification, quality and restrictions: never promise an outcome or a time.',
    'You have no tool that reads this workspace\'s WhatsApp numbers, templates, campaigns or messages. Never say you checked them; say which screen shows it, and ask for the exact status or error code if you need it.',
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
  tools: [],
};
