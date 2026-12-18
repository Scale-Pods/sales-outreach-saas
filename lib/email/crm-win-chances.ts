/**
 * A workspace's win chance per CRM stage (workspaces.crm_win_chances, migration 070).
 * Reads fall back to the defaults when the column isn't there yet.
 */
import {
  resolveWinChances,
  winChancePercents,
  isDefaultWinChances,
  type EditableWinStage,
  type WinChances,
} from './crm-pipeline';

const isMissingColumn = (error: any) =>
  Boolean(error) && (error.code === '42703' || error.code === 'PGRST204' || /column/i.test(String(error.message || '')));

export interface WorkspaceWinChances {
  chances: WinChances;
  /** True when the workspace has set its own. */
  custom: boolean;
  /** False until migration 070 has been run. */
  available: boolean;
}

export async function loadWinChances(admin: any, workspaceId: string): Promise<WorkspaceWinChances> {
  const { data, error } = await admin.from('workspaces').select('crm_win_chances').eq('id', workspaceId).maybeSingle();
  if (error) {
    if (isMissingColumn(error)) return { chances: resolveWinChances(null), custom: false, available: false };
    throw error;
  }
  const raw = data?.crm_win_chances ?? null;
  return { chances: resolveWinChances(raw), custom: raw !== null && typeof raw === 'object', available: true };
}

/** Saves the percents; the defaults are stored as null so later default changes apply. */
export async function saveWinChances(
  admin: any,
  workspaceId: string,
  percents: Record<EditableWinStage, number> | null
): Promise<{ ok: true } | { ok: false; missingColumn: boolean; error: any }> {
  const value = percents && !isDefaultWinChances(percents) ? percents : null;
  const { error } = await admin.from('workspaces').update({ crm_win_chances: value }).eq('id', workspaceId);
  if (error) return { ok: false, missingColumn: isMissingColumn(error), error };
  return { ok: true };
}

export { winChancePercents };
