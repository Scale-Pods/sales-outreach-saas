/** People, lead lists and the Sales CRM, for email and WhatsApp alike. Deal changes go through a card. */
import type { AgentDomainPlugin } from '@/lib/ai/core/registry';
import { workspaceTool } from './tool';

const tools = () => import('@/lib/ai/channel-tools/crm');

// the stages of lib/email/crm-pipeline, named here so registering the plugin loads nothing else
const STAGES = ['lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent', 'won', 'lost'];

export const crmPlugin: AgentDomainPlugin = {
  id: 'crm',
  label: 'Leads & Sales CRM (email and WhatsApp)',
  enabled: true,
  systemGuidance:
    'One Sales CRM serves email and WhatsApp. To move a person or deal to a pipeline stage ("move them to meeting booked"), use `propose_deal_stage`, not `propose_lead_crm_action` (that one only labels a lead inside email campaigns). Find people with `find_people` and lists with `list_lead_lists`. If several people or deals match, ask which.',
  kbCategories: [],
  routes: [],
  tools: [
    workspaceTool({
      name: 'find_people',
      description: 'Find leads by name, company, email or part of a phone number, with whether they have email or WhatsApp and their CRM deals.',
      properties: { query: { type: 'string' }, limit: { type: 'integer', description: 'Default 10, at most 25' } },
      start: 'Looking through your leads...',
      done: 'Looked through your leads',
      run: async (args, ctx) => (await tools()).findPeople(ctx.workspaceId, args),
    }),
    workspaceTool({
      name: 'list_lead_lists',
      description: 'The workspace\'s lead lists and how many leads each has.',
      start: 'Reading lead lists...',
      done: 'Read lead lists',
      run: async (_args, ctx) => (await tools()).listLeadLists(ctx.workspaceId),
    }),
    workspaceTool({
      name: 'propose_deal_stage',
      description: 'Propose moving a person\'s deal to a pipeline stage, or creating their deal at that stage. Changes the CRM only after they approve the card. Sends nothing.',
      properties: {
        lead_id: { type: 'string' },
        person: { type: 'string', description: 'Name, company, email or phone, when you have no lead_id' },
        deal_id: { type: 'string', description: 'Only when the person has several deals' },
        stage: { type: 'string', enum: STAGES },
      },
      required: ['stage'],
      proposes: true,
      start: 'Preparing a CRM change...',
      done: 'Prepared a CRM card',
      run: async (args, ctx) => (await tools()).proposeDealStage(ctx.workspaceId, args),
    }),
  ],
};
