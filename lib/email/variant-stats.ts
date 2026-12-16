/**
 * Per-variant numbers for each campaign step (#13b). Works from the outbound messages that
 * store step_order + variant_id (migration 059). Steps sent before that have no variant data,
 * so they get `null` and the page shows the step totals only.
 * Replies and positive replies are counted the same way as the step totals: against the step
 * the lead was on when it replied, credited to the variant that lead got at that step.
 */
export type VariantStat = {
  variant_id: string;
  name: string;
  sent: number;
  opened: number;
  replied: number;
  positive_replies: number;
};

type StepDef = { step_order: number; variants?: Array<{ id?: string; name?: string; label?: string }> | null };
type LeadRow = { id: string; status?: string | null; replied_at?: string | null; crm_status?: string | null; current_step_order?: number | null };
type SendRow = { campaign_lead_id?: string | null; step_order?: number | null; variant_id?: string | null };

export function computeVariantStats(
  steps: StepDef[],
  leads: LeadRow[],
  sends: SendRow[],
  openedLeadIds: Set<string>
): Map<number, VariantStat[] | null> {
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const out = new Map<number, VariantStat[] | null>();
  for (const step of steps) {
    const byVariant = new Map<string, Set<string>>();
    for (const s of sends) {
      if (s.step_order !== step.step_order || !s.variant_id || !s.campaign_lead_id) continue;
      const set = byVariant.get(s.variant_id) || new Set<string>();
      set.add(s.campaign_lead_id);
      byVariant.set(s.variant_id, set);
    }
    if (byVariant.size === 0) {
      out.set(step.step_order, null);
      continue;
    }
    const defs = Array.isArray(step.variants) ? step.variants : [];
    const ids = [...defs.map((v) => (v?.id ? String(v.id) : '')).filter(Boolean)];
    for (const id of byVariant.keys()) if (!ids.includes(id)) ids.push(id);
    const stats: VariantStat[] = ids.map((id) => {
      const idx = defs.findIndex((v) => String(v?.id || '') === id);
      const def = idx >= 0 ? defs[idx] : null;
      const name = def ? def.name || def.label || `Variant ${String.fromCharCode(65 + idx)}` : 'Removed variant';
      const leadIds = byVariant.get(id) || new Set<string>();
      let opened = 0;
      let replied = 0;
      let positive = 0;
      for (const lid of leadIds) {
        if (openedLeadIds.has(lid)) opened++;
        const l = leadById.get(lid);
        if (!l || (l.current_step_order || 1) !== step.step_order) continue;
        if (l.status === 'replied' || l.replied_at) replied++;
        if (['interested', 'meeting_booked', 'won'].includes(String(l.crm_status || ''))) positive++;
      }
      return { variant_id: id, name, sent: leadIds.size, opened, replied, positive_replies: positive };
    });
    out.set(step.step_order, stats);
  }
  return out;
}
