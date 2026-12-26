/**
 * Core Free Domain Plugin (PR 2)
 *
 * Provides zero-credit product help search (`search_help_center`) and strictly
 * allowlist-validated in-app navigation (`navigate_in_app`).
 */

import {
  getDynamicNavAllowlist,
  validateNavRouteForRole,
  type AgentDomainPlugin,
} from '@/lib/ai/core/registry';
import { searchHelpCenterKb } from '@/lib/ai/kb/search';

export const corePlugin: AgentDomainPlugin = {
  id: 'core',
  label: 'ScalePods Core & Help Center',
  enabled: true,
  systemGuidance:
    'Always cite real Help Center articles via `search_help_center` for product questions, setup guides, or troubleshooting, and emit exact in-app routes via `navigate_in_app` only from the dynamic allowlist.',
  kbCategories: ['credits_billing', 'voice_agents'],
  routes: [
    {
      route: '/dashboard',
      label: 'Workspace Overview',
      description: 'Main workspace onboarding checklist and cross-channel summary',
    },
    {
      route: '/dashboard/leads',
      label: 'Master Leads',
      description: 'Workspace leads directory across campaigns',
    },
    {
      route: '/dashboard/credentials',
      label: 'Credentials & Integrations',
      description: 'Connect your calling setup: Vapi + Twilio, Vapi + Maqsam or Dialnexa',
    },
    {
      route: '/dashboard/billing',
      label: 'Billing & AI Credits',
      description: 'Manage subscription plans, invoices, and ScalePods AI Credit balance',
    },
    {
      route: '/dashboard/settings',
      label: 'Workspace Settings',
      description: 'General workspace settings',
    },
    {
      route: '/dashboard/support',
      label: 'Help & Support',
      description: 'Submit and track support tickets',
    },
  ],
  tools: [
    {
      name: 'search_help_center',
      description:
        'Search verified ScalePods Help Center articles (setup, deliverability, DNS, campaigns, WhatsApp and Meta, Vapi/Twilio/Maqsam/Dialnexa, AI credits, billing) and return grounded citations.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query or question keywords' },
          category: { type: 'string', description: 'Optional KB category slug filter' },
        },
        required: ['query'],
      },
      tier: 'free',
      creditWeight: 0,
      stepLabelStart: 'Searching ScalePods Help Center...',
      stepLabelDone: 'Searched ScalePods Help Center',
      async execute(args, ctx) {
        const query = String(args.query || '').trim();
        const category = typeof args.category === 'string' && args.category.trim() ? args.category.trim() : null;
        // asked from a WhatsApp screen, "template rejected" means a WhatsApp template
        const onWhatsApp = String(ctx.pageContext?.pathname || '').startsWith('/dashboard/whatsapp');
        const hits = await searchHelpCenterKb(query, { category, limit: 4, preferCategory: onWhatsApp ? 'whatsapp' : null });
        return {
          ok: true,
          sources: hits.map((h) => ({
            type: 'help_article',
            slug: h.slug,
            title: h.title,
            category: h.category,
            url: `/help/${h.slug}`,
          })),
          data: {
            count: hits.length,
            articles: hits.map((h) => ({
              slug: h.slug,
              title: h.title,
              category: h.category,
              app_route: h.app_route,
              summary: h.summary,
              content_md: h.content_md,
            })),
          },
        };
      },
    },
    {
      name: 'navigate_in_app',
      description:
        'Provide a verified in-app navigation link strictly from registered ScalePods routes for the user role.',
      parameters: {
        type: 'object',
        properties: {
          route: {
            type: 'string',
            description: 'Exact internal route path registered for the current workspace user role',
          },
          label: { type: 'string', description: 'Short button label (e.g. Open Email Accounts)' },
          reason: { type: 'string', description: 'Brief explanation of why this screen helps' },
        },
        required: ['route', 'label'],
      },
      tier: 'free',
      creditWeight: 0,
      stepLabelStart: 'Resolving in-app destination...',
      stepLabelDone: 'Prepared verified navigation link',
      async execute(args, ctx) {
        const rawRoute = String(args.route || '').trim();
        const check = validateNavRouteForRole(rawRoute, ctx.userRole);
        if (!check.allowed || !check.route) {
          return {
            ok: false,
            code: 'INVALID_OR_UNAUTHORIZED_ROUTE',
            error: check.error || 'Requested navigation route is not allowed.',
            data: {
              allowed_routes: getDynamicNavAllowlist(ctx.userRole).map((r) => r.route),
            },
          };
        }

        const label = String(args.label || check.matchedRoute?.label || 'Open View').trim().slice(0, 80);
        const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 200) : undefined;
        return {
          ok: true,
          navAction: {
            route: check.route,
            label,
            reason,
          },
          data: {
            route: check.route,
            label,
            reason,
          },
        };
      },
    },
  ],
};
