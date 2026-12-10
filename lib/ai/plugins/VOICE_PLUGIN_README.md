# Adding the Voice Agents AI Plugin (No `lib/ai/core/` Edits Required)

1. Create `lib/ai/plugins/voice.ts` exporting `voicePlugin: AgentDomainPlugin`:
   - Set `id: 'voice'`, `enabled: true`, `kbCategories: ['voice_agents']`, and optional `requiredRoles: ['owner', 'admin', 'member']`.
   - Register live Voice UI routes in `routes` (`/dashboard/voice`, `/dashboard/voice/campaigns`, `/dashboard/voice/logs`, `/dashboard/voice/analytics`, `/dashboard/voice/setup`, `/dashboard/credentials`).
   - Add weighted tools in `tools` (`tier: 'metered'`, `creditWeight: 0.1` read / `0.25` write, `requiresApproval: true` for mutating proposals).
2. Import and pass `voicePlugin` into `registerAgentPlugins([...])` inside `lib/ai/plugins/index.ts`.
3. `getAllowedToolsForTier`, `getDynamicNavAllowlist`, `getDynamicKbCategories`, and the tier-enforced router pick up Voice routes, KB docs, and tools automatically without modifying `lib/ai/core/`.
