export type ReoonVerificationStatus =
  | 'safe'
  | 'invalid'
  | 'disposable'
  | 'catch_all'
  | 'role_account'
  | 'spamtrap'
  | 'inbox_full'
  | 'disabled'
  | 'unknown';

export interface ReoonSingleResult {
  email: string;
  status: ReoonVerificationStatus;
  raw: Record<string, any>;
}

export function normalizeReoonStatus(rawStatus: string | undefined | null, raw?: any): ReoonVerificationStatus {
  const s = String(rawStatus || '').toLowerCase().trim();
  if (raw?.is_spamtrap === true || s === 'spamtrap') return 'spamtrap';
  if (raw?.is_disposable === true || s === 'disposable') return 'disposable';
  if (raw?.is_role_account === true || s === 'role_account') return 'role_account';
  if (raw?.is_catch_all === true || s === 'catch_all') return 'catch_all';
  if (s === 'safe' || s === 'valid') return 'safe';
  if (s === 'invalid' || s === 'undeliverable') return 'invalid';
  if (s === 'inbox_full') return 'inbox_full';
  if (s === 'disabled') return 'disabled';
  return 'unknown';
}

export async function verifySingleEmailWithReoon(email: string): Promise<ReoonSingleResult> {
  const apiKey = process.env.REOON_API_KEY;
  if (!apiKey) {
    throw new Error('REOON_API_KEY is not configured');
  }

  const url = new URL('https://emailverifier.reoon.com/api/v1/verify');
  url.searchParams.set('email', email);
  url.searchParams.set('key', apiKey);
  url.searchParams.set('mode', 'power');

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Reoon single verify failed (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  return {
    email: email.toLowerCase(),
    status: normalizeReoonStatus(data.status, data),
    raw: data,
  };
}

export async function createReoonBulkTask(emails: string[], name: string): Promise<{ taskId: string }> {
  const apiKey = process.env.REOON_API_KEY;
  if (!apiKey) {
    throw new Error('REOON_API_KEY is not configured');
  }

  const res = await fetch('https://emailverifier.reoon.com/api/v1/create-bulk-verification-task/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: name.slice(0, 64),
      emails,
      key: apiKey,
    }),
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Reoon bulk task creation failed (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  if (!data.task_id) {
    throw new Error(data.reason || 'Reoon did not return a task_id');
  }

  return { taskId: String(data.task_id) };
}

export async function getReoonBulkTaskResult(taskId: string): Promise<{
  status: 'waiting' | 'running' | 'completed' | 'error';
  progressPct: number;
  results: Record<string, ReoonSingleResult>;
}> {
  const apiKey = process.env.REOON_API_KEY;
  if (!apiKey) {
    throw new Error('REOON_API_KEY is not configured');
  }

  const url = new URL('https://emailverifier.reoon.com/api/v1/get-result-bulk-verification-task/');
  url.searchParams.set('key', apiKey);
  url.searchParams.set('task_id', taskId);

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Reoon bulk poll failed (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  const rawStatus = String(data.status || '').toLowerCase();
  const status: 'waiting' | 'running' | 'completed' | 'error' =
    rawStatus === 'completed'
      ? 'completed'
      : rawStatus === 'running'
      ? 'running'
      : rawStatus === 'error' || rawStatus === 'failed'
      ? 'error'
      : 'waiting';

  const mapped: Record<string, ReoonSingleResult> = {};
  if (data.results && typeof data.results === 'object') {
    for (const [emailKey, rawObj] of Object.entries<any>(data.results)) {
      const cleanEmail = emailKey.toLowerCase();
      mapped[cleanEmail] = {
        email: cleanEmail,
        status: normalizeReoonStatus(rawObj?.status, rawObj),
        raw: rawObj || {},
      };
    }
  }

  return {
    status,
    progressPct: Number(data.progress_percentage || (status === 'completed' ? 100 : 0)),
    results: mapped,
  };
}
