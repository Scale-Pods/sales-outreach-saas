/**
 * Lead Discovery Waterfall Domain Plugin (PR 2)
 *
 * Feature-flagged behind `NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === 'true'`.
 * Strictly separates external Lead Provider Credits (Apollo / Hunter / PDL)
 * from ScalePods AI Credits: never calls paid reveal endpoints automatically inside chat.
 */

import type { AgentDomainPlugin } from '@/lib/ai/core/registry';

export function createLeadGenPlugin(
  enabled = process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === 'true'
): AgentDomainPlugin {
  return {
    id: 'lead_gen',
    label: 'ICP Lead Discovery Waterfall',
    enabled,
    systemGuidance:
      'Lead provider reveals (Apollo, Hunter, People Data Labs) consume external provider credits separate from AI Credits. NEVER auto-trigger paid email/phone reveals from chat without explicit user confirmation on `/dashboard/leads/discover`.',
    kbCategories: ['lead_discovery'],
    routes: [
      {
        route: '/dashboard/leads',
        label: 'Master Leads',
        description: 'View workspace leads and CRM statuses',
      },
      {
        route: '/dashboard/leads/discover',
        label: 'Lead Discovery Waterfall',
        description: 'Search B2B ICP prospects across Apollo, Hunter, and People Data Labs',
      },
    ],
    tools: [
      {
        name: 'plan_lead_discovery_search',
        description:
          'Translate natural-language ICP requirements into structured preview filters without spending external Apollo/Hunter/PDL reveal credits.',
        parameters: {
          type: 'object',
          properties: {
            titles: { type: 'array', items: { type: 'string' } },
            locations: { type: 'array', items: { type: 'string' } },
            industries: { type: 'array', items: { type: 'string' } },
            company_size: { type: 'string' },
            keywords: { type: 'array', items: { type: 'string' } },
            limit: { type: 'integer' },
          },
        },
        tier: 'metered',
        creditWeight: 0.1,
        requiresApproval: false,
        stepLabelStart: 'Structuring ICP discovery filters...',
        stepLabelDone: 'Prepared zero-cost discovery preview plan',
        async execute(args) {
          return {
            ok: true,
            sources: [
              {
                type: 'workspace_data',
                title: 'Lead Discovery Waterfall Planner',
                subtitle: '/dashboard/leads/discover',
                url: '/dashboard/leads/discover',
              },
            ],
            data: {
              preview_only: true,
              external_provider_credits_spent: 0,
              suggested_filters: {
                titles: Array.isArray(args.titles) ? args.titles : [],
                locations: Array.isArray(args.locations) ? args.locations : [],
                industries: Array.isArray(args.industries) ? args.industries : [],
                companySize: typeof args.company_size === 'string' ? args.company_size : undefined,
                keywords: Array.isArray(args.keywords) ? args.keywords : [],
                limit: Math.min(25, Math.max(1, Number(args.limit || 10))),
                revealMode: 'preview',
              },
              note: 'Run this search in 0-credit preview mode on /dashboard/leads/discover before explicitly unlocking emails or phones.',
            },
          };
        },
      },
    ],
  };
}

export const leadGenPlugin = createLeadGenPlugin();
