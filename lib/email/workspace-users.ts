import { createAdminClient } from '@/lib/email/supabase/admin';

export interface CachedWorkspaceUser {
  user_id: string;
  email: string;
  full_name: string;
  cached_at: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;
const CACHE_KEY = '__scalepods_workspace_user_cache_v1__';

function getUserCache(): Map<string, CachedWorkspaceUser> {
  const g = globalThis as any;
  if (!g[CACHE_KEY]) {
    g[CACHE_KEY] = new Map<string, CachedWorkspaceUser>();
  }
  return g[CACHE_KEY];
}

export function seedWorkspaceUserCache(
  userId: string | null | undefined,
  email?: string | null,
  fullName?: string | null
): void {
  if (!userId) return;
  const cleanEmail = (email || '').trim();
  const cleanName = (fullName || '').trim();
  if (!cleanEmail && !cleanName) return;

  const cache = getUserCache();
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
  const existing = cache.get(userId);
  cache.set(userId, {
    user_id: userId,
    email: cleanEmail || existing?.email || '',
    full_name: cleanName || existing?.full_name || '',
    cached_at: Date.now(),
  });
}

/**
 * Resolves workspace member display names and emails using:
 * 1) 5-minute in-memory cache (seeded automatically from JWT claims)
 * 2) Batch `user_profiles` query
 * 3) `admin.auth.admin.getUserById()` fallback ONLY for uncached users missing email
 */
export async function resolveWorkspaceUsers(
  userIds: string[]
): Promise<Map<string, { email: string; full_name: string }>> {
  const result = new Map<string, { email: string; full_name: string }>();
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return result;

  const cache = getUserCache();
  const now = Date.now();
  const uncachedIds: string[] = [];

  for (const uid of uniqueIds) {
    const hit = cache.get(uid);
    if (hit && now - hit.cached_at < CACHE_TTL_MS && hit.email) {
      result.set(uid, { email: hit.email, full_name: hit.full_name });
    } else {
      uncachedIds.push(uid);
    }
  }

  if (uncachedIds.length === 0) {
    return result;
  }

  const admin = createAdminClient();
  const { data: profiles } = await admin
    .from('user_profiles')
    .select('user_id, full_name')
    .in('user_id', uncachedIds);

  const profileNameMap = new Map<string, string>(
    (profiles || []).map((p: any) => [p.user_id, String(p.full_name || '').trim()])
  );

  await Promise.all(
    uncachedIds.map(async (uid) => {
      const profileName = profileNameMap.get(uid) || '';
      let email = '';
      let metaName = '';
      try {
        const { data } = await admin.auth.admin.getUserById(uid);
        email = data?.user?.email || '';
        metaName = String(data?.user?.user_metadata?.full_name || '').trim();
      } catch {
        // Ignore single-user lookup failure
      }
      const resolvedName = profileName || metaName || email.split('@')[0] || uid.slice(0, 8);
      const resolvedEmail = email || resolvedName;
      seedWorkspaceUserCache(uid, resolvedEmail, resolvedName);
      result.set(uid, { email: resolvedEmail, full_name: resolvedName });
    })
  );

  return result;
}
