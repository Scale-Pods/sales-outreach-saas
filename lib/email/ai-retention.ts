import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { createAdminClient } from './supabase/admin';

/**
 * Deletes AI agent chat sessions and uploaded files that are past their 30-day retention window.
 * Safe to invoke daily from worker-runner or via CRON_SECRET-protected cron endpoint.
 */
export async function cleanupExpiredAiRetention(options?: { now?: Date }): Promise<{
  success: boolean;
  deletedSessions: number;
  deletedUploads: number;
  deletedStorageObjects: number;
  cutoffIso: string;
}> {
  const admin = createAdminClient();
  const refNow = options?.now || new Date();
  const nowIso = refNow.toISOString();
  const thirtyDaysAgoIso = new Date(refNow.getTime() - 30 * 86400_000).toISOString();

  // 1. Find all expired uploads (either expires_at < now OR created_at < now - 30d)
  const { data: expiredUploads, error: uploadSelErr } = await admin
    .from('ai_agent_uploads')
    .select('id, storage_path, workspace_id')
    .or(`expires_at.lt.${nowIso},created_at.lt.${thirtyDaysAgoIso}`);

  if (uploadSelErr) {
    throw new Error(`Failed querying expired uploads: ${uploadSelErr.message}`);
  }

  // Also collect uploads attached to expired sessions (about to cascade delete)
  const { data: expiredSessions, error: sessSelErr } = await admin
    .from('ai_agent_sessions')
    .select('id')
    .or(`expires_at.lt.${nowIso},created_at.lt.${thirtyDaysAgoIso}`);

  if (sessSelErr) {
    throw new Error(`Failed querying expired sessions: ${sessSelErr.message}`);
  }

  const expiredSessionIds = (expiredSessions || []).map((s: any) => s.id);
  let sessionUploadRows: Array<{ id: string; storage_path: string; workspace_id: string }> = [];
  if (expiredSessionIds.length > 0) {
    const { data: sUploads } = await admin
      .from('ai_agent_uploads')
      .select('id, storage_path, workspace_id')
      .in('session_id', expiredSessionIds);
    sessionUploadRows = (sUploads || []) as Array<{ id: string; storage_path: string; workspace_id: string }>;
  }

  const allUploadMap = new Map<string, string>();
  for (const row of [...(expiredUploads || []), ...sessionUploadRows]) {
    if (row.id && inWorkspaceFolder(row.workspace_id, row.storage_path)) {
      allUploadMap.set(row.id, row.storage_path);
    }
  }

  const storagePaths = Array.from(new Set(allUploadMap.values()));
  let deletedStorageObjects = 0;

  if (storagePaths.length > 0) {
    // Delete storage objects in batches of 100
    for (let i = 0; i < storagePaths.length; i += 100) {
      const batch = storagePaths.slice(i, i + 100);
      const { data: removed, error: rmErr } = await admin.storage
        .from('ai-agent-uploads')
        .remove(batch);
      if (!rmErr && Array.isArray(removed)) {
        deletedStorageObjects += removed.length;
      } else if (!rmErr) {
        deletedStorageObjects += batch.length;
      }
    }
  }

  const uploadIds = Array.from(allUploadMap.keys());
  let deletedUploads = 0;
  if (uploadIds.length > 0) {
    const { data: delUp } = await admin
      .from('ai_agent_uploads')
      .delete()
      .in('id', uploadIds)
      .select('id');
    deletedUploads = delUp?.length || 0;
  }

  let deletedSessions = 0;
  if (expiredSessionIds.length > 0) {
    const { data: delSess, error: delSessErr } = await admin
      .from('ai_agent_sessions')
      .delete()
      .in('id', expiredSessionIds)
      .select('id');
    if (delSessErr) {
      throw new Error(`Failed deleting expired AI sessions: ${delSessErr.message}`);
    }
    deletedSessions = delSess?.length || 0;
  }

  return {
    success: true,
    deletedSessions,
    deletedUploads,
    deletedStorageObjects,
    cutoffIso: thirtyDaysAgoIso,
  };
}
