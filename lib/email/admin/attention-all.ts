/**
 * Email and WhatsApp problems in one list, for the admin overview and the daily digest. A workspace
 * with trouble on both shows once, with its WhatsApp items marked as such.
 */
import { getWhatsAppAttention } from '@/lib/whatsapp/admin/attention';
import { getPlatformAttention, type AttentionWorkspace, type PlatformAttention } from './attention';

const ORDER = { critical: 0, warning: 1, info: 2 } as const;

export function mergeAttention(email: PlatformAttention, whatsapp: PlatformAttention): PlatformAttention {
  const byId = new Map<string, AttentionWorkspace>(email.workspaces.map((w) => [w.workspaceId, { ...w, issues: [...w.issues] }]));
  for (const wa of whatsapp.workspaces) {
    const issues = wa.issues.map((i) => ({ ...i, channel: 'whatsapp' as const, label: `WhatsApp: ${i.label}` }));
    const seen = byId.get(wa.workspaceId);
    if (seen) seen.issues.push(...issues);
    else byId.set(wa.workspaceId, { ...wa, issues });
  }
  const workspaces = [...byId.values()].map((w) => {
    const issues = w.issues.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.count - a.count);
    const count = (s: keyof typeof ORDER) => issues.filter((i) => i.severity === s).length;
    return { ...w, issues, critical: count('critical'), warning: count('warning'), info: count('info') };
  });
  workspaces.sort((a, b) => b.critical - a.critical || b.warning - a.warning || b.info - a.info || a.name.localeCompare(b.name));
  return {
    checkedAt: email.checkedAt,
    engine: email.engine,
    workspaces,
    truncated: [...new Set([...email.truncated, ...whatsapp.truncated.map((t) => `WhatsApp ${t}`)])],
    checksFailed: [...email.checksFailed, ...whatsapp.checksFailed.map((c) => `WhatsApp ${c}`)],
  };
}

export async function getAllAttention(db: any, opsDb: any, now: Date = new Date()): Promise<PlatformAttention> {
  const [email, whatsapp] = await Promise.all([getPlatformAttention(db, opsDb, now), getWhatsAppAttention(db, opsDb, now)]);
  return mergeAttention(email, whatsapp);
}
