/**
 * Keeps leads on the right step when a campaign step is deleted. Steps are renumbered 1, 2, 3...
 * after a delete, but each lead stores the number of the step it waits for. Without moving that
 * number too, a lead waiting for old step 3 pointed at nothing (and got step 1 again) or skipped one.
 */

type Db = { from: (table: string) => any };

/**
 * Moves every lead that is past the deleted step down by one. A lead waiting for the deleted
 * step itself keeps its number, which now belongs to the step that followed it.
 */
export async function shiftLeadsAfterStepRemoval(
  db: Db,
  params: { campaignId: string; workspaceId: string; removedOrder: number; highestOrder: number }
): Promise<void> {
  // Lowest first, so a lead is never moved twice.
  for (let order = params.removedOrder + 1; order <= params.highestOrder; order++) {
    const { error } = await db
      .from('campaign_leads')
      .update({ current_step_order: order - 1, updated_at: new Date().toISOString() })
      .eq('campaign_id', params.campaignId)
      .eq('workspace_id', params.workspaceId)
      .eq('current_step_order', order);
    if (error) throw new Error(error.message);
  }
}

/**
 * The step a lead should get next: the one it points at, or the next one after it when that
 * number no longer exists. Null when the lead is past the last step, so nothing is left to send.
 */
export function resolveCurrentStep<T extends { step_order: number }>(steps: T[], currentStepOrder: number): T | null {
  const ordered = [...steps].sort((a, b) => a.step_order - b.step_order);
  return ordered.find((s) => s.step_order >= currentStepOrder) ?? null;
}

export function resolveNextStep<T extends { step_order: number }>(steps: T[], currentStepOrder: number): T | null {
  const ordered = [...steps].sort((a, b) => a.step_order - b.step_order);
  return ordered.find((s) => s.step_order > currentStepOrder) ?? null;
}
