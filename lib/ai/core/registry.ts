/**
 * ScalePods AI Unified Plugin Registry Contract (PR 2)
 *
 * Strictly decoupled from concrete domain plugins and frontend UI:
 * `lib/ai/core/*` NEVER imports concrete plugins from `lib/ai/plugins/*`.
 * Domain barrels register plugins at startup / entrypoint via `registerAgentPlugins`.
 */

export type WorkspaceUserRole = 'owner' | 'admin' | 'member';
export type AgentToolTier = 'free' | 'metered';

export interface AgentNavRoute {
  route: string;
  label: string;
  description: string;
  requiredRoles?: WorkspaceUserRole[];
}

export interface ToolSourceCitation {
  type: 'help_article' | 'workspace_data';
  slug?: string;
  title: string;
  subtitle?: string;
  category?: string;
  url?: string;
}

export interface NavInstruction {
  route: string;
  label: string;
  reason?: string;
}

export interface ToolExecutionResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  code?: string;
  sources?: ToolSourceCitation[];
  pendingAction?: any;
  navAction?: NavInstruction;
}

export interface ToolExecutionContext {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceUserRole;
  message?: string;
  pageContext?: Record<string, any> | null;
  activeCampaignId?: string | null;
  activeThreadKey?: string | null;
  customVarKeys?: string[];
  signal?: AbortSignal;
}

export interface RegisteredAgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  tier: AgentToolTier;
  creditWeight: number;
  requiresApproval?: boolean;
  requiredRoles?: WorkspaceUserRole[];
  stepLabelStart?: string;
  stepLabelDone?: string;
  execute(args: Record<string, any>, ctx: ToolExecutionContext): Promise<ToolExecutionResult>;
}

export interface AgentDomainPlugin {
  id: string;
  label: string;
  enabled: boolean;
  systemGuidance: string;
  routes: AgentNavRoute[];
  kbCategories: string[];
  requiredRoles?: WorkspaceUserRole[];
  tools: RegisteredAgentTool[];
}

const REGISTRY_GLOBAL_KEY = '__scalepods_ai_plugin_registry_v1__';

function getPluginMap(): Map<string, AgentDomainPlugin> {
  const g = globalThis as any;
  if (!g[REGISTRY_GLOBAL_KEY]) {
    g[REGISTRY_GLOBAL_KEY] = new Map<string, AgentDomainPlugin>();
  }
  return g[REGISTRY_GLOBAL_KEY] as Map<string, AgentDomainPlugin>;
}

export function rolePermits(
  userRole: WorkspaceUserRole | string | null | undefined,
  requiredRoles?: WorkspaceUserRole[]
): boolean {
  if (!requiredRoles || requiredRoles.length === 0) return true;
  const normalized = (userRole || 'member') as WorkspaceUserRole;
  return requiredRoles.includes(normalized);
}

export function registerAgentPlugin(plugin: AgentDomainPlugin): void {
  if (!plugin || !plugin.id) return;
  getPluginMap().set(plugin.id, plugin);
}

export function registerAgentPlugins(plugins: AgentDomainPlugin[]): void {
  for (const p of plugins) {
    registerAgentPlugin(p);
  }
}

export function unregisterAgentPlugin(pluginId: string): boolean {
  return getPluginMap().delete(pluginId);
}

export function clearRegisteredPlugins(): void {
  getPluginMap().clear();
}

export function getRegisteredPlugins(role: WorkspaceUserRole = 'member'): AgentDomainPlugin[] {
  const out: AgentDomainPlugin[] = [];
  for (const plugin of getPluginMap().values()) {
    if (!plugin.enabled) continue;
    if (!rolePermits(role, plugin.requiredRoles)) continue;
    out.push(plugin);
  }
  return out;
}

/**
 * Enforces strict server-side tier and role tool whitelisting.
 * Free turns ONLY receive `tier === 'free'` tools.
 * Metered turns receive both `'free'` and `'metered'` tools permitted for the user's role.
 */
export function getAllowedToolsForTier(
  tier: AgentToolTier,
  role: WorkspaceUserRole = 'member'
): RegisteredAgentTool[] {
  const plugins = getRegisteredPlugins(role);
  const seen = new Set<string>();
  const tools: RegisteredAgentTool[] = [];

  for (const plugin of plugins) {
    for (const tool of plugin.tools) {
      if (tier === 'free' && tool.tier !== 'free') continue;
      if (!rolePermits(role, tool.requiredRoles)) continue;
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      tools.push(tool);
    }
  }

  return tools;
}

export function getAuthorizedTool(
  toolName: string,
  tier: AgentToolTier,
  role: WorkspaceUserRole = 'member'
): RegisteredAgentTool | null {
  const allowed = getAllowedToolsForTier(tier, role);
  return allowed.find((t) => t.name === toolName) || null;
}

export function getDynamicNavAllowlist(role: WorkspaceUserRole = 'member'): AgentNavRoute[] {
  const plugins = getRegisteredPlugins(role);
  const seen = new Set<string>();
  const routes: AgentNavRoute[] = [];

  for (const plugin of plugins) {
    for (const navRoute of plugin.routes) {
      if (!rolePermits(role, navRoute.requiredRoles)) continue;
      const key = canonicalizeRouteKey(navRoute.route);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      routes.push(navRoute);
    }
  }

  return routes;
}

export function getDynamicKbCategories(role: WorkspaceUserRole = 'owner'): string[] {
  const plugins = getRegisteredPlugins(role);
  const categories = new Set<string>();
  for (const plugin of plugins) {
    for (const cat of plugin.kbCategories) {
      if (cat && cat.trim()) categories.add(cat.trim());
    }
  }
  return Array.from(categories);
}

function canonicalizeRouteKey(raw: string): string | null {
  try {
    const u = new URL(raw, 'https://scalepods.local');
    if (u.origin !== 'https://scalepods.local') return null;
    const pathname = u.pathname !== '/' && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
    const entries = Array.from(u.searchParams.entries()).sort(([a], [b]) => a.localeCompare(b));
    const qs = new URLSearchParams(entries).toString();
    return qs ? `${pathname}?${qs}` : pathname;
  } catch {
    return null;
  }
}

function hasUnsafeUrlEncodingOrTraversal(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return true;
  if (/[\x00-\x1f\x7f\s]/.test(raw)) return true;

  let current = raw;
  for (let i = 0; i < 3; i++) {
    const lower = current.toLowerCase();
    if (
      lower.includes('\\') ||
      lower.includes('..') ||
      lower.startsWith('//') ||
      lower.includes('://') ||
      lower.startsWith('javascript:') ||
      lower.startsWith('data:') ||
      lower.startsWith('vbscript:') ||
      lower.includes('%2f%2f') ||
      lower.includes('%5c') ||
      lower.includes('%2e%2e')
    ) {
      return true;
    }
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      return true;
    }
  }

  if (!current.startsWith('/')) return true;
  if (current.startsWith('//') || current.includes('\\') || current.includes('..')) return true;
  return false;
}

export interface NavValidationResult {
  allowed: boolean;
  route?: string;
  matchedRoute?: AgentNavRoute;
  error?: string;
}

/**
 * Validates any proposed in-app route strictly against `getDynamicNavAllowlist(role)`.
 * Blocks external origins, protocol-relative //, backslashes, traversal (..), scripts,
 * encoded bypasses, and routes belonging to disabled plugins or higher roles.
 */
export function validateNavRouteForRole(
  rawRoute: string,
  role: WorkspaceUserRole = 'member'
): NavValidationResult {
  const trimmed = String(rawRoute || '').trim();
  if (hasUnsafeUrlEncodingOrTraversal(trimmed)) {
    return {
      allowed: false,
      error: 'Blocked unsafe or malformed navigation path.',
    };
  }

  const candidateKey = canonicalizeRouteKey(trimmed);
  if (!candidateKey) {
    return {
      allowed: false,
      error: 'Invalid internal navigation route.',
    };
  }

  const candidateUrl = new URL(candidateKey, 'https://scalepods.local');
  const candidatePath = candidateUrl.pathname;

  // 1. Deny immediately if the route matches any registered plugin route requiring a higher role
  for (const plugin of Array.from(getPluginMap().values())) {
    if (!plugin.enabled) continue;
    for (const entry of plugin.routes) {
      const allowedKey = canonicalizeRouteKey(entry.route);
      if (allowedKey === candidateKey) {
        if (!rolePermits(role, plugin.requiredRoles) || !rolePermits(role, entry.requiredRoles)) {
          return {
            allowed: false,
            error: `Route "${trimmed}" is not permitted for role "${role}".`,
          };
        }
      }
    }
  }

  const allowlist = getDynamicNavAllowlist(role);
  const CONTEXT_QUERY_PARAMS = new Set(['campaignId', 'thread', 'ctab', 'leadId']);

  for (const entry of allowlist) {
    const allowedKey = canonicalizeRouteKey(entry.route);
    if (!allowedKey) continue;
    if (candidateKey === allowedKey) {
      return {
        allowed: true,
        route: entry.route,
        matchedRoute: entry,
      };
    }

    // Allow deep-linking safe context params (e.g. campaignId, thread) ONLY when
    // the base pathname AND registered query keys match an allowed entry, and no unknown `tab`/`section` param is smuggled.
    const allowedUrl = new URL(allowedKey, 'https://scalepods.local');
    if (candidatePath === allowedUrl.pathname) {
      const allowedEntries = Array.from(allowedUrl.searchParams.entries());
      const matchesAllRequiredParams = allowedEntries.every(
        ([k, v]) => candidateUrl.searchParams.get(k) === v
      );
      const onlyAllowedExtras = Array.from(candidateUrl.searchParams.keys()).every(
        (k) => allowedUrl.searchParams.has(k) || CONTEXT_QUERY_PARAMS.has(k)
      );
      if (allowedEntries.length > 0 && matchesAllRequiredParams && onlyAllowedExtras) {
        return {
          allowed: true,
          route: `${candidatePath}${candidateUrl.search}`,
          matchedRoute: entry,
        };
      }
    }
  }

  return {
    allowed: false,
    error: `Route "${trimmed}" is not registered or not permitted for role "${role}".`,
  };
}
