/**
 * External Domain Plugin Barrel (PR 2)
 *
 * Lives strictly outside `lib/ai/core/` so the core router and registry stay
 * decoupled from concrete domain plugins.
 */

import { registerAgentPlugins } from '@/lib/ai/core/registry';
import { corePlugin } from '@/lib/ai/plugins/core';
import { emailPlugin } from '@/lib/ai/plugins/email';
import { createLeadGenPlugin } from '@/lib/ai/plugins/lead-gen';
import { voicePlugin } from '@/lib/ai/plugins/voice';
import { whatsappPlugin } from '@/lib/ai/plugins/whatsapp';
import { crmPlugin } from '@/lib/ai/plugins/crm';
import { outreachPlugin } from '@/lib/ai/plugins/outreach';
import { supportPlugin } from '@/lib/ai/plugins/support';

export function initAgentPlugins(): void {
  registerAgentPlugins([
    corePlugin,
    emailPlugin,
    voicePlugin,
    whatsappPlugin,
    crmPlugin,
    outreachPlugin,
    supportPlugin,
    createLeadGenPlugin(process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === 'true'),
  ]);
}

initAgentPlugins();

export { corePlugin, emailPlugin, voicePlugin, whatsappPlugin, crmPlugin, outreachPlugin, supportPlugin, createLeadGenPlugin };
