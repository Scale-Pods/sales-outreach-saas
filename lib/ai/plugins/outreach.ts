/** A draft outreach on email, WhatsApp or both, saved after the person approves the card. */
import type { AgentDomainPlugin } from '@/lib/ai/core/registry';
import { AUDIENCE_PARAMETERS } from '@/lib/ai/channel-tools/audience-parameters';
import { workspaceTool } from './tool';

const STEP = { day: { type: 'integer', description: 'Day of the outreach it goes on, from 1; later for each follow-up' } };

export const outreachPlugin: AgentDomainPlugin = {
  id: 'outreach',
  label: 'Outreach (email and WhatsApp together)',
  enabled: true,
  systemGuidance:
    'When one set of leads should be followed up on both email and WhatsApp, use `propose_outreach`. It saves a draft only. For email alone use `propose_create_campaign_from_brief`; for WhatsApp alone `propose_whatsapp_campaign`. You can never start or send an outreach or a campaign: the person presses Start.',
  kbCategories: [],
  routes: [{ route: '/dashboard/outreach', label: 'Outreach', description: 'One lead list over email and WhatsApp campaigns' }],
  tools: [
    workspaceTool({
      name: 'propose_outreach',
      description: 'Propose a new outreach over email, WhatsApp or both for one set of leads. Approving the card saves a DRAFT; nothing is sent. WhatsApp steps need approved template names.',
      properties: {
        name: { type: 'string' },
        audience: AUDIENCE_PARAMETERS,
        email: {
          type: 'object',
          properties: {
            inboxes: { type: 'array', items: { type: 'string' }, description: 'Sending addresses; leave out to use every active inbox' },
            steps: {
              type: 'array',
              items: { type: 'object', properties: { ...STEP, subject: { type: 'string' }, body: { type: 'string', description: 'Plain text; {{first_name}} and {{company}} are filled in' } }, required: ['day', 'body'] },
            },
          },
          required: ['steps'],
        },
        whatsapp: {
          type: 'object',
          properties: {
            steps: {
              type: 'array',
              items: { type: 'object', properties: { ...STEP, template: { type: 'string' }, language: { type: 'string' }, params: { type: 'array', items: { type: 'string' } } }, required: ['day', 'template'] },
            },
          },
          required: ['steps'],
        },
        timezone: { type: 'string' },
        send_days: { type: 'array', items: { type: 'string', enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] } },
        send_window_start: { type: 'string', description: 'HH:MM' },
        send_window_end: { type: 'string', description: 'HH:MM' },
      },
      required: ['name', 'audience'],
      proposes: true,
      start: 'Preparing an outreach draft...',
      done: 'Prepared an outreach draft card',
      run: async (args, ctx) => (await import('@/lib/ai/channel-tools/outreach')).proposeOutreach(ctx.workspaceId, args),
    }),
  ],
};
