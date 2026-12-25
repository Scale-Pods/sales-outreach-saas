/**
 * Re-ordering a sequence. Each place keeps its own wait and timing; what moves is the email written
 * there (its versions and whether it is plain text).
 */

export interface ReorderableStep {
  id: string;
  variants: unknown;
  text_only: boolean;
}

/** `order` lists the step ids in the order their emails should now go. Null when it isn't a re-order of these steps. */
export function reorderStepContent<T extends ReorderableStep>(steps: T[], order: unknown): T[] | null {
  if (!Array.isArray(order) || order.length !== steps.length || new Set(order).size !== steps.length) return null;
  const byId = new Map(steps.map((s) => [s.id, s]));
  if (!order.every((id) => byId.has(id as string))) return null;
  return steps.map((place, i) => {
    const from = byId.get(order[i] as string)!;
    return { ...place, variants: from.variants, text_only: from.text_only };
  });
}
