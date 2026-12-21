export const EMAIL_TAB_LABELS: Record<string, string> = {
  fleet: 'Email accounts',
  accounts: 'Email accounts',
  campaigns: 'Campaigns',
  leads: 'Leads',
  unibox: 'Unibox',
  crm: 'Sales CRM',
  reports: 'Reports',
  agents: 'AI agents',
  copilot: 'AI copilot',
  'ai-settings': 'AI copilot',
  settings: 'Email settings',
  blocklist: 'Settings',
  webhooks: 'Settings',
  team: 'Settings',
  'audit-logs': 'Settings',
  profile: 'Settings',
  billing: 'Settings',
};

const CANONICAL_TAB_KEYS: Record<string, string> = {
  fleet: 'fleet',
  accounts: 'fleet',
  campaigns: 'campaigns',
  leads: 'leads',
  unibox: 'unibox',
  crm: 'crm',
  reports: 'reports',
  agents: 'agents',
  copilot: 'ai-settings',
  'ai-settings': 'ai-settings',
  settings: 'settings',
  blocklist: 'settings',
  webhooks: 'settings',
  team: 'settings',
  'audit-logs': 'settings',
  profile: 'settings',
  billing: 'settings',
};

export function resolveEmailTabKey(tab?: string | null): string {
  const key = String(tab || '').trim().toLowerCase();
  return CANONICAL_TAB_KEYS[key] ?? 'fleet';
}

export function resolveEmailTabLabel(tab?: string | null): string {
  const key = String(tab || '').trim().toLowerCase();
  return EMAIL_TAB_LABELS[key] ?? 'Email accounts';
}
