/**
 * Workspace API keys (migration 071).
 * A key is shown once when it is made; only its SHA-256 hash and a short prefix are stored.
 * Requests to /api/v1/* send it as "Authorization: Bearer sp_live_...".
 */
import crypto from 'crypto';

export const API_KEY_SCOPES = ['leads:read', 'leads:write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const API_KEY_SCOPE_LABELS: Record<ApiKeyScope, string> = {
  'leads:read': 'Read leads',
  'leads:write': 'Add and update leads',
};

/** Active (not revoked) keys a workspace may hold at once. */
export const MAX_ACTIVE_API_KEYS = 10;
export const API_KEY_NAME_MAX = 80;

const KEY_START = 'sp_live_';
const KEY_PATTERN = /^sp_live_[A-Za-z0-9_-]{43}$/;
/** Shown in the list so people can tell keys apart: "sp_live_" plus 6 characters. */
const PREFIX_LENGTH = KEY_START.length + 6;
/** last_used_at is written at most this often per key. */
const LAST_USED_WRITE_MS = 60_000;

const KEY_COLUMNS = 'id, workspace_id, name, key_prefix, scopes, created_by, created_at, last_used_at, revoked_at';

export type ApiKeyRow = {
  id: string;
  workspace_id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  created_by: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

export function hashApiKey(key: string): string {
  return crypto.createHash('sha256').update(key, 'utf8').digest('hex');
}

export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = KEY_START + crypto.randomBytes(32).toString('base64url');
  return { key, prefix: key.slice(0, PREFIX_LENGTH), hash: hashApiKey(key) };
}

export function looksLikeApiKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

/** The key from "Authorization: Bearer <key>", or null. */
export function readBearerKey(request: Request): string | null {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function isMissingTableError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table/i.test(msg);
}

export type ApiKeyInput = { name: string; scopes: ApiKeyScope[] };

export function validateApiKeyInput(body: any): { ok: true; value: ApiKeyInput } | { ok: false; error: string } {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name) return { ok: false, error: 'Give the key a name, like "Zapier" or "Website form".' };
  if (name.length > API_KEY_NAME_MAX) return { ok: false, error: `Key names can be up to ${API_KEY_NAME_MAX} characters.` };
  let scopes: ApiKeyScope[] = [...API_KEY_SCOPES];
  if (body?.scopes !== undefined) {
    if (!Array.isArray(body.scopes) || body.scopes.length === 0) {
      return { ok: false, error: 'Pick at least one permission for the key.' };
    }
    const picked = new Set<ApiKeyScope>();
    for (const s of body.scopes) {
      if (!(API_KEY_SCOPES as readonly string[]).includes(s)) return { ok: false, error: `Unknown permission: ${String(s)}` };
      picked.add(s as ApiKeyScope);
    }
    scopes = API_KEY_SCOPES.filter((s) => picked.has(s));
  }
  return { ok: true, value: { name, scopes } };
}

/** What the dashboard shows for a key; never the hash. */
export function publicApiKey(row: ApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.key_prefix,
    scopes: row.scopes || [],
    created_by: row.created_by,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
    active: !row.revoked_at,
  };
}

export async function listApiKeys(admin: any, workspaceId: string): Promise<{ available: boolean; keys: ApiKeyRow[] }> {
  const { data, error } = await admin
    .from('workspace_api_keys')
    .select(KEY_COLUMNS)
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    if (isMissingTableError(error)) return { available: false, keys: [] };
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  return { available: true, keys: (data || []) as ApiKeyRow[] };
}

export type CreateApiKeyResult =
  | { ok: true; key: string; row: ApiKeyRow }
  | { ok: false; reason: 'missing_table' | 'limit'; error: string };

export async function createApiKey(
  admin: any,
  params: { workspaceId: string; userId: string; name: string; scopes: ApiKeyScope[] }
): Promise<CreateApiKeyResult> {
  const current = await listApiKeys(admin, params.workspaceId);
  if (!current.available) {
    return { ok: false, reason: 'missing_table', error: 'API keys need a database update first.' };
  }
  const active = current.keys.filter((k) => !k.revoked_at).length;
  if (active >= MAX_ACTIVE_API_KEYS) {
    return {
      ok: false,
      reason: 'limit',
      error: `A workspace can have ${MAX_ACTIVE_API_KEYS} active keys. Revoke one you no longer use first.`,
    };
  }
  const made = generateApiKey();
  const { data, error } = await admin
    .from('workspace_api_keys')
    .insert({
      workspace_id: params.workspaceId,
      name: params.name,
      key_prefix: made.prefix,
      key_hash: made.hash,
      scopes: params.scopes,
      created_by: params.userId,
    })
    .select(KEY_COLUMNS)
    .single();
  if (error) {
    if (isMissingTableError(error)) return { ok: false, reason: 'missing_table', error: 'API keys need a database update first.' };
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  return { ok: true, key: made.key, row: data as ApiKeyRow };
}

export async function revokeApiKey(
  admin: any,
  params: { workspaceId: string; keyId: string; userId: string; now?: Date }
): Promise<{ ok: true; row: ApiKeyRow } | { ok: false; reason: 'not_found' | 'missing_table' }> {
  const { data, error } = await admin
    .from('workspace_api_keys')
    .update({ revoked_at: (params.now || new Date()).toISOString(), revoked_by: params.userId })
    .eq('id', params.keyId)
    .eq('workspace_id', params.workspaceId)
    .is('revoked_at', null)
    .select(KEY_COLUMNS);
  if (error) {
    if (isMissingTableError(error)) return { ok: false, reason: 'missing_table' };
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { ok: true, row: row as ApiKeyRow } : { ok: false, reason: 'not_found' };
}

export type ApiKeyAuth =
  | { ok: true; workspaceId: string; keyId: string; scopes: ApiKeyScope[] }
  | { ok: false; status: 401 | 403 | 503; error: string };

/**
 * Checks the request's API key and that it has the scope the endpoint needs.
 * Revoked and unknown keys get the same answer, so a caller can't tell them apart.
 */
export async function authenticateApiKey(
  admin: any,
  request: Request,
  scope: ApiKeyScope,
  now: Date = new Date()
): Promise<ApiKeyAuth> {
  const key = readBearerKey(request);
  if (!key) return { ok: false, status: 401, error: 'Send your API key as "Authorization: Bearer <key>".' };
  if (!looksLikeApiKey(key)) return { ok: false, status: 401, error: 'Invalid API key.' };

  const { data, error } = await admin
    .from('workspace_api_keys')
    .select('id, workspace_id, scopes, last_used_at, revoked_at')
    .eq('key_hash', hashApiKey(key))
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return { ok: false, status: 503, error: 'The API is not available yet.' };
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  if (!data || data.revoked_at) return { ok: false, status: 401, error: 'Invalid API key.' };

  const scopes = (Array.isArray(data.scopes) ? data.scopes : []) as ApiKeyScope[];
  if (!scopes.includes(scope)) {
    return { ok: false, status: 403, error: `This API key doesn't have the ${scope} permission.` };
  }

  const lastUsed = data.last_used_at ? Date.parse(data.last_used_at) : 0;
  if (!lastUsed || now.getTime() - lastUsed >= LAST_USED_WRITE_MS) {
    try {
      await admin
        .from('workspace_api_keys')
        .update({ last_used_at: now.toISOString() })
        .eq('id', data.id)
        .is('revoked_at', null);
    } catch {
      // last used is informational only
    }
  }
  return { ok: true, workspaceId: data.workspace_id, keyId: data.id, scopes };
}
