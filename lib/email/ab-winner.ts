/**
 * Picks the winning A/B version of a step by reply rate, once there is enough to go on.
 * The winner gets all further sends (weight 100, the others 0), and the step is marked so it is
 * decided only once; "Test again" in the editor clears the mark.
 */
import { computeVariantStats, type VariantStat } from './variant-stats';
import { fetchAllRows } from './chunked-supabase';
import { AB_MIN_LEAD, AB_MIN_REPLIES, AB_MIN_SENDS } from './ab-limits';

export { AB_MIN_LEAD, AB_MIN_REPLIES, AB_MIN_SENDS };

export function chooseWinner(stats: VariantStat[]): VariantStat | null {
  if (stats.length < 2 || stats.some((s) => s.sent < AB_MIN_SENDS)) return null;
  const rate = (s: VariantStat) => s.replied / s.sent;
  const [best, next] = [...stats].sort((a, b) => rate(b) - rate(a));
  if (best.replied < AB_MIN_REPLIES) return null;
  if (rate(best) <= rate(next) || rate(best) < rate(next) * AB_MIN_LEAD) return null;
  return best;
}

/** The versions still being tested: an explicit share of 0 means the user switched one off. */
function liveVariants(step: any): any[] {
  const list: any[] = Array.isArray(step?.variants) ? step.variants : [];
  return list.filter((v) => v?.id && (v.weight === undefined || v.weight === null || Number(v.weight) > 0));
}

export function isUndecidedTest(step: any): boolean {
  const list: any[] = Array.isArray(step?.variants) ? step.variants : [];
  return !list.some((v) => v?.auto_winner_at) && liveVariants(step).length > 1;
}

export function applyWinner(variants: any[], winnerId: string, stat: VariantStat, nowIso: string): any[] {
  return variants.map((v) =>
    String(v.id) === winnerId
      ? { ...v, weight: 100, auto_winner_at: nowIso, auto_winner_note: `${stat.replied} replies from ${stat.sent} sends` }
      : { ...v, weight: 0 }
  );
}

/**
 * Checks each undecided A/B step of one campaign and saves a winner where there is one.
 * Updates `steps` in place so the current dispatch run already uses it. Never throws.
 */
export async function pickAbWinners(admin: any, campaign: any, steps: any[], nowIso: string): Promise<number> {
  if (campaign?.ab_auto_winner !== true) return 0;
  const open = (steps || []).filter(isUndecidedTest);
  if (open.length === 0) return 0;
  try {
    const sends = await fetchAllRows<any>(
      () =>
        admin
          .from('messages')
          .select('campaign_lead_id, step_order, variant_id')
          .eq('campaign_id', campaign.id)
          .eq('workspace_id', campaign.workspace_id)
          .eq('direction', 'outbound')
          .in('step_order', open.map((s) => s.step_order))
          .not('variant_id', 'is', null),
      { maxRows: 200_000 }
    );
    if (sends.error || sends.rows.length < AB_MIN_SENDS * 2) return 0;
    const leads = await fetchAllRows<any>(
      () =>
        admin
          .from('campaign_leads')
          .select('id, status, replied_at, crm_status, current_step_order')
          .eq('campaign_id', campaign.id)
          .eq('workspace_id', campaign.workspace_id),
      { maxRows: 250_000 }
    );
    if (leads.error) return 0;
    const stats = computeVariantStats(open, leads.rows, sends.rows, new Set());
    let decided = 0;
    for (const step of open) {
      const live = new Set(liveVariants(step).map((v) => String(v.id)));
      const winner = chooseWinner((stats.get(step.step_order) || []).filter((s) => live.has(s.variant_id)));
      if (!winner) continue;
      const variants = applyWinner(step.variants, winner.variant_id, winner, nowIso);
      const { error } = await admin
        .from('campaign_steps')
        .update({ variants, updated_at: nowIso })
        .eq('id', step.id)
        .eq('campaign_id', campaign.id);
      if (!error) {
        step.variants = variants;
        decided++;
      }
    }
    return decided;
  } catch (err: any) {
    console.warn('[ab-winner] could not check the test:', err?.message || err);
    return 0;
  }
}
